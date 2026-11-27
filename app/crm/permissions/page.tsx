import { requireArea } from "@/lib/crm/auth";
import { permissionMatrix } from "@/lib/crm/permissions";
import PermissionsView from "@/components/crm/PermissionsView";
import { PageHead } from "@/components/crm/ListTools";

export const dynamic = "force-dynamic";

/* Permissions (Super Admin only): which tabs each role opens, and whether it may add, edit or delete there */
export default async function PermissionsPage() {
  await requireArea("permissions");
  const roles = await permissionMatrix();
  return (
    <>
      <PageHead
        title="Permissions"
        sub="Choose which tabs each role can open, and switch off adding, editing or deleting for a role. Every change is in the Audit Log."
      />
      <PermissionsView initial={roles} />
    </>
  );
}
