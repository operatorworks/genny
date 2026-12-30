import { roleName, referencePromptRoles } from "@genny/contracts";
export function PromptRoleOptions() {
  return referencePromptRoles.map((r) => (
    <option key={r} value={r}>
      {roleName(r)}
    </option>
  ));
}
