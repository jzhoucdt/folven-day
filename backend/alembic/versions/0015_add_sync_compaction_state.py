"""Add sync_compaction_state table to persist sync_compaction_floor."""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "sync_compaction_state",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "compaction_floor",
            sa.BigInteger().with_variant(sa.Integer(), "sqlite"),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint("compaction_floor >= 0", name=op.f("ck_sync_compaction_state_compaction_floor")),
    )


def downgrade() -> None:
    op.drop_table("sync_compaction_state")
