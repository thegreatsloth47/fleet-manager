"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  capabilityKeys,
  capabilityLabels,
  type CapabilitySettings,
} from "@/modules/organizations/capabilities";

export default function CapabilityForm({
  organizationId,
  settings,
}: {
  organizationId: string;
  settings: CapabilitySettings;
}) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [stale, setStale] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || stale) return;
    const form = new FormData(event.currentTarget);
    const changes = Object.fromEntries(
      capabilityKeys.map((key) => [key, form.has(key)]),
    );
    if (changes.maintenance && !changes.meters) {
      setMessage(
        "Maintenance requires mileage. Enable mileage or disable both.",
      );
      return;
    }
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(
        `/api/organizations/${organizationId}/capabilities`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expected_version: settings.version, changes }),
        },
      );
      if (!response.ok) {
        const result: unknown = await response.json();
        const error =
          result && typeof result === "object"
            ? Reflect.get(result, "error")
            : null;
        setMessage(
          typeof error === "string" ? error : "Unable to save capabilities.",
        );
        setStale(response.status === 409);
        return;
      }
      setMessage("Capabilities saved.");
      router.refresh();
    } catch {
      setMessage(
        "Unable to confirm the save. Reload to check the current settings.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <fieldset disabled={pending || stale}>
        <legend>Enabled capabilities</legend>
        {capabilityKeys.map((key) => (
          <label key={key}>
            <input type="checkbox" name={key} defaultChecked={settings[key]} />
            {capabilityLabels[key]}
          </label>
        ))}
        <button type="submit">
          {pending ? "Saving…" : "Save capabilities"}
        </button>
      </fieldset>
      {message && <p role="status">{message}</p>}
      {stale && (
        <button type="button" onClick={() => router.refresh()}>
          Reload settings
        </button>
      )}
    </form>
  );
}
