import asyncio
import json
from collections import defaultdict
from collections.abc import Awaitable, Callable, Collection
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from fastapi import WebSocket

DEFAULT_MAX_QUEUE_SIZE = 64
DEFAULT_SEND_TIMEOUT = 5.0
DEFAULT_CLOSE_TIMEOUT = 2.0
REVOKED_CLOSE_CODE = 4001
UNAUTHORIZED_CLOSE_CODE = 4401
EVICTED_CLOSE_CODE = 1008
SHUTDOWN_CLOSE_CODE = 1001
MAX_REVOCATION_RECHECKS = 3


@dataclass
class _ConnectionEntry:
    user_id: UUID
    session_id: UUID
    websocket: WebSocket
    queue: asyncio.Queue[str]
    writer_task: asyncio.Task[None] = field(init=False)


class WebSocketHub:
    def __init__(
        self,
        *,
        max_queue_size: int = DEFAULT_MAX_QUEUE_SIZE,
        send_timeout: float = DEFAULT_SEND_TIMEOUT,
        close_timeout: float = DEFAULT_CLOSE_TIMEOUT,
    ) -> None:
        if max_queue_size < 1:
            raise ValueError("max_queue_size must be >= 1")
        if send_timeout <= 0:
            raise ValueError("send_timeout must be > 0")
        if close_timeout <= 0:
            raise ValueError("close_timeout must be > 0")
        self._max_queue_size = max_queue_size
        self._send_timeout = send_timeout
        self._close_timeout = close_timeout
        self._connections: dict[UUID, dict[WebSocket, _ConnectionEntry]] = defaultdict(dict)
        self._tasks: set[asyncio.Task[None]] = set()
        self._revocation_version = 0
        self._lock = asyncio.Lock()

    def _track_task(self, task: asyncio.Task[None]) -> asyncio.Task[None]:
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    def _register_entry(
        self,
        user_id: UUID,
        session_id: UUID,
        websocket: WebSocket,
    ) -> None:
        entry = _ConnectionEntry(
            user_id=user_id,
            session_id=session_id,
            websocket=websocket,
            queue=asyncio.Queue(maxsize=self._max_queue_size),
        )
        entry.writer_task = self._track_task(
            asyncio.create_task(
                self._writer_loop(entry),
                name=f"ws-writer-{user_id}-{session_id}",
            )
        )
        self._connections[user_id][websocket] = entry

    async def connect(
        self,
        user_id: UUID,
        session_id: UUID,
        websocket: WebSocket,
        authorization_close_code: Callable[[], Awaitable[int | None]],
    ) -> bool:
        # Revocation takes this lock after committing and increments
        # _revocation_version. Snapshot the version before running handshake
        # I/O so we can detect any concurrent revocation before registering.
        async with self._lock:
            revocation_version = self._revocation_version

        close_code = await authorization_close_code()
        if close_code is not None:
            await self._safe_close(websocket, code=close_code)
            return False

        await websocket.accept()

        for attempt in range(MAX_REVOCATION_RECHECKS + 1):
            async with self._lock:
                if self._revocation_version == revocation_version:
                    self._register_entry(user_id, session_id, websocket)
                    return True
                revocation_version = self._revocation_version

            if attempt == MAX_REVOCATION_RECHECKS:
                break

            close_code = await authorization_close_code()
            if close_code is not None:
                await self._safe_close(websocket, code=close_code)
                return False

        await self._safe_close(websocket, code=UNAUTHORIZED_CLOSE_CODE)
        return False

    async def disconnect(self, user_id: UUID, websocket: WebSocket) -> None:
        async with self._lock:
            connections = self._connections.get(user_id)
            if connections is None:
                return
            entry = connections.pop(websocket, None)
            if not connections:
                self._connections.pop(user_id, None)
        if entry is not None:
            await self._stop_entries((entry,), close_code=None)

    async def close_sessions(self, user_id: UUID, session_ids: Collection[UUID]) -> None:
        session_ids = set(session_ids)
        if not session_ids:
            return
        async with self._lock:
            self._revocation_version += 1
            connections = self._connections.get(user_id, {})
            selected = [
                entry for entry in connections.values() if entry.session_id in session_ids
            ]
            for entry in selected:
                del connections[entry.websocket]
            if not connections:
                self._connections.pop(user_id, None)
        await self._stop_entries(selected, close_code=REVOKED_CLOSE_CODE)

    async def close_user(self, user_id: UUID) -> None:
        async with self._lock:
            self._revocation_version += 1
            connections = self._connections.pop(user_id, {})
        await self._stop_entries(tuple(connections.values()), close_code=REVOKED_CLOSE_CODE)

    async def shutdown(self) -> None:
        async with self._lock:
            entries = [
                entry
                for user_connections in self._connections.values()
                for entry in user_connections.values()
            ]
            self._connections.clear()
        await self._stop_entries(entries, close_code=SHUTDOWN_CLOSE_CODE)
        while self._tasks:
            pending = tuple(self._tasks)
            await asyncio.gather(*pending, return_exceptions=True)

    async def send_text(self, user_id: UUID, websocket: WebSocket, text: str) -> bool:
        overflowed: list[_ConnectionEntry] = []
        async with self._lock:
            entry = self._connections.get(user_id, {}).get(websocket)
            if entry is None:
                return False
            try:
                entry.queue.put_nowait(text)
            except asyncio.QueueFull:
                self._connections[user_id].pop(websocket, None)
                if not self._connections[user_id]:
                    self._connections.pop(user_id, None)
                overflowed.append(entry)
        if overflowed:
            self._schedule_eviction(overflowed)
            return False
        return True

    async def broadcast(self, user_id: UUID, event: str, data: Any) -> None:
        if not self._connections.get(user_id):
            return
        payload = json.dumps(
            {"type": event, "data": data},
            separators=(",", ":"),
            ensure_ascii=False,
        )
        overflowed: list[_ConnectionEntry] = []
        async with self._lock:
            connections = self._connections.get(user_id)
            if not connections:
                return
            for entry in tuple(connections.values()):
                try:
                    entry.queue.put_nowait(payload)
                except asyncio.QueueFull:
                    connections.pop(entry.websocket, None)
                    overflowed.append(entry)
            if not connections:
                self._connections.pop(user_id, None)
        if overflowed:
            self._schedule_eviction(overflowed)

    async def _writer_loop(self, entry: _ConnectionEntry) -> None:
        evict = False
        try:
            while True:
                payload = await entry.queue.get()
                await asyncio.wait_for(
                    entry.websocket.send_text(payload),
                    timeout=self._send_timeout,
                )
        except asyncio.CancelledError:
            raise
        except Exception:
            evict = True
        finally:
            if evict:
                removed = await self._remove_entry(entry.user_id, entry.websocket, entry)
                if removed:
                    await self._safe_close(entry.websocket, code=EVICTED_CLOSE_CODE)

    async def _remove_entry(
        self,
        user_id: UUID,
        websocket: WebSocket,
        expected: _ConnectionEntry,
    ) -> bool:
        async with self._lock:
            connections = self._connections.get(user_id)
            if connections is None or connections.get(websocket) is not expected:
                return False
            connections.pop(websocket, None)
            if not connections:
                self._connections.pop(user_id, None)
            return True

    def _schedule_eviction(self, entries: list[_ConnectionEntry]) -> None:
        for entry in entries:
            if not entry.writer_task.done():
                entry.writer_task.cancel()
        self._track_task(
            asyncio.create_task(
                self._stop_entries(entries, close_code=EVICTED_CLOSE_CODE),
                name="ws-evict",
            )
        )

    async def _stop_entries(
        self,
        entries: Collection[_ConnectionEntry],
        *,
        close_code: int | None,
    ) -> None:
        if not entries:
            return
        for entry in entries:
            if not entry.writer_task.done():
                entry.writer_task.cancel()
        await asyncio.gather(
            *(entry.writer_task for entry in entries),
            return_exceptions=True,
        )
        if close_code is not None:
            await asyncio.gather(
                *(self._safe_close(entry.websocket, code=close_code) for entry in entries),
                return_exceptions=True,
            )

    async def _safe_close(self, websocket: WebSocket, *, code: int) -> None:
        try:
            await asyncio.wait_for(
                websocket.close(code=code),
                timeout=self._close_timeout,
            )
        except Exception:
            pass


hub = WebSocketHub()


def get_default_hub() -> WebSocketHub:
    return hub
