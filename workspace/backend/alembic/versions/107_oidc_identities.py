"""Bind self-hosted OIDC subjects to workspace accounts."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "107"
down_revision = "106"
branch_labels = None
depends_on = None
deployment_backward_compatible = True


def upgrade():
    op.create_table(
        "oidc_identities",
        sa.Column("issuer", sa.Text(), primary_key=True),
        sa.Column("subject", sa.Text(), primary_key=True),
        sa.Column("user_id", UUID(as_uuid=False), sa.ForeignKey("users.id", ondelete="CASCADE"),
                  nullable=False, unique=True),
    )


def downgrade():
    op.drop_table("oidc_identities")
