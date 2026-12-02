export const capabilityKeys = ["meters", "maintenance", "service"] as const;

type CapabilityKey = (typeof capabilityKeys)[number];
export type Capabilities = Record<CapabilityKey, boolean>;
export type CapabilitySettings = Capabilities & {
  version: number;
  active: boolean;
};

export const capabilityLabels: Record<CapabilityKey, string> = {
  meters: "Mileage",
  maintenance: "Maintenance",
  service: "Service history",
};

export function parseCapabilityChanges(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { expected_version, changes } = input as Record<string, unknown>;
  if (
    typeof expected_version !== "number" ||
    !Number.isInteger(expected_version) ||
    expected_version < 0 ||
    expected_version > 2147483647 ||
    !changes ||
    typeof changes !== "object" ||
    Array.isArray(changes) ||
    Object.keys(input).some(
      (key) => key !== "expected_version" && key !== "changes",
    )
  )
    return null;
  const flags: Partial<Capabilities> = {};
  for (const [key, value] of Object.entries(changes)) {
    const capability = capabilityKeys.find((supported) => supported === key);
    if (!capability || typeof value !== "boolean") return null;
    flags[capability] = value;
  }
  return { expected_version, changes: flags };
}
