"""Scrub password_hash from historical user_profile sync_changelog payloads."""

import sqlalchemy as sa
from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    dialect = op.get_context().dialect.name
    if dialect == "postgresql":
        op.execute(
            sa.text(
                """
                UPDATE sync_changelog
                SET payload_json = payload_json - 'password_hash'
                WHERE entity_type = 'user_profile'
                  AND jsonb_typeof(payload_json) = 'object'
                  AND payload_json - 'password_hash' IS DISTINCT FROM payload_json
                """
            )
        )
    elif dialect == "sqlite":
        op.execute(
            sa.text(
                """
                UPDATE sync_changelog
                SET payload_json = json_remove(payload_json, '$.password_hash')
                WHERE entity_type = 'user_profile'
                  AND json_valid(payload_json)
                  AND json_type(payload_json) = 'object'
                  AND json_type(payload_json, '$.password_hash') IS NOT NULL
                """
            )
        )


def downgrade() -> None:
    # Scrubbed credential hashes are intentionally not restored on downgrade.
    pass
