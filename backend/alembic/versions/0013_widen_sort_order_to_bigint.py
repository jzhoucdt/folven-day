"""Widen sort_order from INTEGER to BIGINT across ordered entities."""

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None

TABLES_WITH_SORT_ORDER = (
    "projects",
    "tags",
    "tasks",
    "subtasks",
    "smart_filters",
    "habits",
)


def upgrade() -> None:
    for table in TABLES_WITH_SORT_ORDER:
        with op.batch_alter_table(table) as batch_op:
            batch_op.alter_column(
                "sort_order",
                existing_type=sa.Integer(),
                type_=sa.BigInteger(),
                existing_nullable=False,
                existing_server_default=sa.text("0"),
            )


def downgrade() -> None:
    for table in reversed(TABLES_WITH_SORT_ORDER):
        with op.batch_alter_table(table) as batch_op:
            batch_op.alter_column(
                "sort_order",
                existing_type=sa.BigInteger(),
                type_=sa.Integer(),
                existing_nullable=False,
                existing_server_default=sa.text("0"),
            )
