"""Add optional min_server_version to app_releases for self-hosted update gating."""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "app_releases",
        sa.Column("min_server_version", sa.Text(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("app_releases", "min_server_version")
