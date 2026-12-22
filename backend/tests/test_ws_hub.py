import asyncio
import json
from uuid import uuid4

import pytest

from app.ws import hub as hub_module
from app.ws.hub import (
    EVICTED_CLOSE_CODE,
    REVOKED_CLOSE_CODE,
    SHUTDOWN_CLOSE_CODE,
    WebSocketHub,
)


class FakeWebSocket:
    def __init__(
        self,
        *,
        block_send: asyncio.Event | None = None,
        send_error: Exception | None = None,
        close_delay: float = 0.0,
        block_close: asyncio.Event | None = None,
    ) -> None:
        self.accepted = False
        self.sent_texts: list[str] = []
        self.closed_codes: list[int] = []
        self.block_send = block_send
        self.send_error = send_error
        self.close_delay = close_delay
        self.block_close = block_close
        self.close_started = asyncio.Event()
        self.send_started = asyncio.Event()
        self.closed = asyncio.Event()
        self.received_event = asyncio.Event()

    async def accept(self) -> None:
        self.accepted = True

    async def send_text(self, text: str) -> None:
        self.send_started.set()
        if self.send_error is not None:
            raise self.send_error
        if self.block_send is not None:
            await self.block_send.wait()
        self.sent_texts.append(text)
        self.received_event.set()

    async def close(self, code: int = 1000) -> None:
        self.close_started.set()
        if self.close_delay > 0:
            await asyncio.sleep(self.close_delay)
        if self.block_close is not None:
            await self.block_close.wait()
        self.closed_codes.append(code)
        self.closed.set()


async def _allow_auth() -> int | None:
    return None


async def _wait_for_messages(ws: FakeWebSocket, count: int, timeout: float = 1.0) -> None:
    async def _poll() -> None:
        while len(ws.sent_texts) < count:
            ws.received_event.clear()
            if len(ws.sent_texts) >= count:
                return
            await ws.received_event.wait()

    await asyncio.wait_for(_poll(), timeout=timeout)


@pytest.mark.asyncio
async def test_broadcast_does_not_block_healthy_connections_on_stalled_peer() -> None:
    ws_hub = WebSocketHub(max_queue_size=8, send_timeout=5.0)
    user_id = uuid4()
    stalled_release = asyncio.Event()
    stalled = FakeWebSocket(block_send=stalled_release)
    healthy = FakeWebSocket()

    assert await ws_hub.connect(user_id, uuid4(), stalled, _allow_auth)
    assert await ws_hub.connect(user_id, uuid4(), healthy, _allow_auth)

    try:
        # First broadcast starts blocking inside stalled.send_text.
        await asyncio.wait_for(
            ws_hub.broadcast(user_id, "sync_available", {"seq": 1}),
            timeout=0.2,
        )
        await asyncio.wait_for(stalled.send_started.wait(), timeout=0.5)

        # Subsequent broadcasts must still return immediately and reach healthy peer.
        await asyncio.wait_for(
            ws_hub.broadcast(user_id, "sync_available", {"seq": 2}),
            timeout=0.2,
        )
        await _wait_for_messages(healthy, 2)

        assert [json.loads(msg) for msg in healthy.sent_texts] == [
            {"type": "sync_available", "data": {"seq": 1}},
            {"type": "sync_available", "data": {"seq": 2}},
        ]
        assert stalled.sent_texts == []
    finally:
        stalled_release.set()
        await ws_hub.shutdown()


@pytest.mark.asyncio
async def test_broadcast_pre_serializes_json_once(monkeypatch: pytest.MonkeyPatch) -> None:
    ws_hub = WebSocketHub()
    user_id = uuid4()
    sockets = [FakeWebSocket() for _ in range(3)]
    for ws in sockets:
        assert await ws_hub.connect(user_id, uuid4(), ws, _allow_auth)

    calls = 0
    real_dumps = json.dumps

    def counting_dumps(*args, **kwargs):
        nonlocal calls
        calls += 1
        return real_dumps(*args, **kwargs)

    monkeypatch.setattr(hub_module.json, "dumps", counting_dumps)

    try:
        # Broadcasting to a user with no connections should not serialize.
        await ws_hub.broadcast(uuid4(), "sync_available", {"seq": 0})
        assert calls == 0

        await ws_hub.broadcast(user_id, "focus_state_changed", {"state": "running"})
        assert calls == 1

        for ws in sockets:
            await _wait_for_messages(ws, 1)
            assert json.loads(ws.sent_texts[0]) == {
                "type": "focus_state_changed",
                "data": {"state": "running"},
            }
    finally:
        await ws_hub.shutdown()


@pytest.mark.asyncio
async def test_stalled_connection_evicted_on_queue_overflow() -> None:
    ws_hub = WebSocketHub(max_queue_size=2, send_timeout=10.0, close_timeout=1.0)
    user_id = uuid4()
    stalled_release = asyncio.Event()
    stalled = FakeWebSocket(block_send=stalled_release)
    healthy = FakeWebSocket()

    assert await ws_hub.connect(user_id, uuid4(), stalled, _allow_auth)
    assert await ws_hub.connect(user_id, uuid4(), healthy, _allow_auth)
    stalled_writer = ws_hub._connections[user_id][stalled].writer_task

    try:
        # Message 1 is dequeued by stalled's writer and blocks inside send_text.
        await ws_hub.broadcast(user_id, "ev", {"n": 1})
        await asyncio.wait_for(stalled.send_started.wait(), timeout=0.5)

        # Messages 2 and 3 fill stalled's bounded queue (maxsize=2), while healthy drains them.
        await ws_hub.broadcast(user_id, "ev", {"n": 2})
        await _wait_for_messages(healthy, 2)
        await ws_hub.broadcast(user_id, "ev", {"n": 3})
        await _wait_for_messages(healthy, 3)

        # Message 4 overflows stalled's queue and must evict it without blocking.
        await asyncio.wait_for(
            ws_hub.broadcast(user_id, "ev", {"n": 4}),
            timeout=0.2,
        )

        # Stalled connection is already removed from the hub immediately.
        assert stalled not in ws_hub._connections.get(user_id, {})
        assert healthy in ws_hub._connections.get(user_id, {})

        # Eviction task finishes stopping the writer and closing the socket.
        await asyncio.wait_for(stalled.closed.wait(), timeout=1.0)
        assert stalled.closed_codes == [EVICTED_CLOSE_CODE]
        assert stalled_writer.done()

        # Healthy connection received all 4 broadcasts cleanly.
        await _wait_for_messages(healthy, 4)
        assert [json.loads(m)["data"]["n"] for m in healthy.sent_texts] == [1, 2, 3, 4]
    finally:
        stalled_release.set()
        await ws_hub.shutdown()


@pytest.mark.asyncio
async def test_stalled_connection_evicted_on_send_timeout() -> None:
    ws_hub = WebSocketHub(max_queue_size=8, send_timeout=0.05, close_timeout=1.0)
    user_id = uuid4()
    stalled_release = asyncio.Event()
    stalled = FakeWebSocket(block_send=stalled_release)
    healthy = FakeWebSocket()

    assert await ws_hub.connect(user_id, uuid4(), stalled, _allow_auth)
    assert await ws_hub.connect(user_id, uuid4(), healthy, _allow_auth)
    stalled_writer = ws_hub._connections[user_id][stalled].writer_task

    try:
        await ws_hub.broadcast(user_id, "ev", {"n": 1})
        await _wait_for_messages(healthy, 1)

        await asyncio.wait_for(stalled.closed.wait(), timeout=1.0)
        await asyncio.wait_for(stalled_writer, timeout=1.0)

        assert stalled.closed_codes == [EVICTED_CLOSE_CODE]
        assert stalled not in ws_hub._connections.get(user_id, {})
        assert healthy in ws_hub._connections.get(user_id, {})

        await ws_hub.broadcast(user_id, "ev", {"n": 2})
        await _wait_for_messages(healthy, 2)
    finally:
        stalled_release.set()
        await ws_hub.shutdown()


@pytest.mark.asyncio
async def test_connection_evicted_on_send_error() -> None:
    ws_hub = WebSocketHub(max_queue_size=8, send_timeout=1.0, close_timeout=1.0)
    user_id = uuid4()
    broken = FakeWebSocket(send_error=RuntimeError("connection reset"))
    healthy = FakeWebSocket()

    assert await ws_hub.connect(user_id, uuid4(), broken, _allow_auth)
    assert await ws_hub.connect(user_id, uuid4(), healthy, _allow_auth)
    broken_writer = ws_hub._connections[user_id][broken].writer_task

    try:
        await ws_hub.broadcast(user_id, "ev", {"n": 1})
        await asyncio.wait_for(broken.closed.wait(), timeout=1.0)
        await asyncio.wait_for(broken_writer, timeout=1.0)

        assert broken.closed_codes == [EVICTED_CLOSE_CODE]
        assert broken not in ws_hub._connections.get(user_id, {})
        await _wait_for_messages(healthy, 1)
    finally:
        await ws_hub.shutdown()


@pytest.mark.asyncio
async def test_disconnect_stops_writer_task_without_closing_socket() -> None:
    ws_hub = WebSocketHub()
    user_id = uuid4()
    ws = FakeWebSocket()

    assert await ws_hub.connect(user_id, uuid4(), ws, _allow_auth)
    writer_task = ws_hub._connections[user_id][ws].writer_task
    assert not writer_task.done()

    await ws_hub.disconnect(user_id, ws)

    assert writer_task.done()
    assert user_id not in ws_hub._connections
    assert ws.closed_codes == []
    assert not ws_hub._tasks


@pytest.mark.asyncio
async def test_close_sessions_stops_only_selected_sessions() -> None:
    ws_hub = WebSocketHub()
    user_id = uuid4()
    sid1, sid2 = uuid4(), uuid4()
    ws1 = FakeWebSocket()
    ws2 = FakeWebSocket()

    assert await ws_hub.connect(user_id, sid1, ws1, _allow_auth)
    assert await ws_hub.connect(user_id, sid2, ws2, _allow_auth)
    writer1 = ws_hub._connections[user_id][ws1].writer_task
    writer2 = ws_hub._connections[user_id][ws2].writer_task

    try:
        await ws_hub.close_sessions(user_id, [sid1])

        assert writer1.done()
        assert ws1.closed_codes == [REVOKED_CLOSE_CODE]
        assert not writer2.done()
        assert ws2.closed_codes == []

        await ws_hub.broadcast(user_id, "ev", {"ok": True})
        await _wait_for_messages(ws2, 1)
        assert ws1.sent_texts == []
    finally:
        await ws_hub.shutdown()


@pytest.mark.asyncio
async def test_close_user_stops_all_user_writers_and_closes_sockets() -> None:
    ws_hub = WebSocketHub()
    user1, user2 = uuid4(), uuid4()
    u1_ws1, u1_ws2, u2_ws = FakeWebSocket(), FakeWebSocket(), FakeWebSocket()

    assert await ws_hub.connect(user1, uuid4(), u1_ws1, _allow_auth)
    assert await ws_hub.connect(user1, uuid4(), u1_ws2, _allow_auth)
    assert await ws_hub.connect(user2, uuid4(), u2_ws, _allow_auth)
    u1_w1 = ws_hub._connections[user1][u1_ws1].writer_task
    u1_w2 = ws_hub._connections[user1][u1_ws2].writer_task
    u2_w = ws_hub._connections[user2][u2_ws].writer_task

    try:
        await ws_hub.close_user(user1)

        assert u1_w1.done()
        assert u1_w2.done()
        assert u1_ws1.closed_codes == [REVOKED_CLOSE_CODE]
        assert u1_ws2.closed_codes == [REVOKED_CLOSE_CODE]
        assert user1 not in ws_hub._connections

        assert not u2_w.done()
        await ws_hub.broadcast(user2, "ev", {"alive": True})
        await _wait_for_messages(u2_ws, 1)
    finally:
        await ws_hub.shutdown()



@pytest.mark.asyncio
async def test_send_text_uses_connection_writer_queue() -> None:
    ws_hub = WebSocketHub()
    user_id = uuid4()
    ws = FakeWebSocket()
    assert await ws_hub.connect(user_id, uuid4(), ws, _allow_auth)

    try:
        assert await ws_hub.send_text(user_id, ws, "pong")
        await _wait_for_messages(ws, 1)
        assert ws.sent_texts == ["pong"]
    finally:
        await ws_hub.shutdown()


@pytest.mark.asyncio
async def test_shutdown_waits_for_pending_eviction_close() -> None:
    ws_hub = WebSocketHub(max_queue_size=1, send_timeout=5.0, close_timeout=2.0)
    user_id = uuid4()
    close_release = asyncio.Event()
    send_release = asyncio.Event()
    stalled = FakeWebSocket(block_send=send_release, block_close=close_release)
    assert await ws_hub.connect(user_id, uuid4(), stalled, _allow_auth)

    await ws_hub.broadcast(user_id, "event", {"n": 1})
    await asyncio.wait_for(stalled.send_started.wait(), timeout=0.5)
    await ws_hub.broadcast(user_id, "event", {"n": 2})
    await ws_hub.broadcast(user_id, "event", {"n": 3})
    await asyncio.wait_for(stalled.close_started.wait(), timeout=0.5)
    eviction_tasks = tuple(task for task in ws_hub._tasks if task.get_name() == "ws-evict")
    assert len(eviction_tasks) == 1

    shutdown_task = asyncio.create_task(ws_hub.shutdown())
    await asyncio.sleep(0)
    assert not shutdown_task.done()
    close_release.set()
    await asyncio.wait_for(shutdown_task, timeout=1.0)

    assert eviction_tasks[0].done()
    assert stalled.closed_codes == [EVICTED_CLOSE_CODE]
    assert not ws_hub._tasks
    assert not ws_hub._connections

@pytest.mark.asyncio
async def test_shutdown_drains_all_tasks_and_connections() -> None:
    ws_hub = WebSocketHub(max_queue_size=1, send_timeout=10.0, close_timeout=1.0)
    user_id = uuid4()
    stalled_release = asyncio.Event()
    stalled = FakeWebSocket(block_send=stalled_release, close_delay=0.05)
    healthy = FakeWebSocket()

    assert await ws_hub.connect(user_id, uuid4(), stalled, _allow_auth)
    assert await ws_hub.connect(user_id, uuid4(), healthy, _allow_auth)
    stalled_writer = ws_hub._connections[user_id][stalled].writer_task
    healthy_writer = ws_hub._connections[user_id][healthy].writer_task

    # Trigger an in-flight overflow eviction on stalled before shutdown,
    # while healthy drains its messages and stays connected until shutdown.
    await ws_hub.broadcast(user_id, "ev", {"n": 1})
    await asyncio.wait_for(stalled.send_started.wait(), timeout=0.5)
    await _wait_for_messages(healthy, 1)
    await ws_hub.broadcast(user_id, "ev", {"n": 2})
    await _wait_for_messages(healthy, 2)
    await ws_hub.broadcast(user_id, "ev", {"n": 3})

    await asyncio.wait_for(ws_hub.shutdown(), timeout=1.0)

    assert stalled_writer.done()
    assert healthy_writer.done()
    assert healthy.closed_codes == [SHUTDOWN_CLOSE_CODE]
    assert not ws_hub._connections
    assert not ws_hub._tasks
