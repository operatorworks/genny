import { roleName, promptRoles } from "@genny/contracts";
export function PromptRoleOptions() {
  return promptRoles.map((r) => (
    <option key={r} value={r}>
      {roleName(r)}
    </option>
  ));
}
