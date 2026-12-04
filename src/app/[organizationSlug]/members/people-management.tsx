"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  canInviteRole,
  isRole,
  roleLabels,
  roles,
  type Invitation,
  type Member,
} from "@/modules/organizations/people";

export default function PeopleManagement({
  organizationId,
  members,
  invitations,
  role,
}: {
  organizationId: string;
  members: Member[];
  invitations: Invitation[];
  role: "owner" | "admin";
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    error: boolean;
  }>();
  const [stale, setStale] = useState(false);
  const locked = saving || refreshing || stale;
  const activeOwners = members.filter(
    (member) => member.role === "owner" && member.status === "active",
  ).length;

  async function save(
    event: FormEvent<HTMLFormElement>,
    fields: (form: FormData) => object,
  ) {
    event.preventDefault();
    if (locked) return;
    const { submitter } = event.nativeEvent as SubmitEvent;
    const form = event.currentTarget;
    const values = new FormData(form, submitter);
    setSaving(true);
    setFeedback(undefined);
    try {
      const response = await fetch(
        `/api/organizations/${organizationId}/people`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(fields(values)),
        },
      );
      const { message, error } = await response.json();
      if (!response.ok) {
        setStale([403, 404, 409].includes(response.status));
        setFeedback({
          message: error ?? "Unable to save changes.",
          error: true,
        });
        return;
      }
      form.reset();
      setFeedback({ message, error: false });
      startRefresh(() => router.refresh());
    } catch {
      setStale(true);
      setFeedback({
        message:
          "The result could not be confirmed. Refresh before trying again.",
        error: true,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div aria-live="polite" role="status">
        {saving || refreshing
          ? "Updating organization…"
          : feedback?.error
            ? null
            : feedback?.message}
      </div>
      {feedback?.error && <p role="alert">{feedback.message}</p>}
      {stale && (
        <button type="button" onClick={() => window.location.reload()}>
          Refresh directory
        </button>
      )}
      <section aria-labelledby="members-heading">
        <h2 id="members-heading">Members</h2>
        {!members.length && <p>No members found.</p>}
        <ul>
          {members.map((member) => {
            const name = member.email ?? member.user_id;
            const active = member.status === "active";
            const lastOwner =
              active && member.role === "owner" && activeOwners === 1;
            return (
              <li key={member.user_id}>
                <h3>{name}</h3>
                <p>
                  {isRole(member.role) ? roleLabels[member.role] : member.role}{" "}
                  · {active ? "Active" : "Revoked"}
                </p>
                {role === "owner" &&
                  (lastOwner ? (
                    <p>The last active owner must remain.</p>
                  ) : (
                    <form
                      key={member.version}
                      aria-label={`Manage ${name}`}
                      onSubmit={(event) =>
                        save(event, (values) => ({
                          action: values.get("action"),
                          userId: member.user_id,
                          version: member.version,
                          ...(values.get("action") === "revoke"
                            ? {}
                            : { role: values.get("role") }),
                        }))
                      }
                    >
                      <fieldset disabled={locked}>
                        <label>
                          Role{" "}
                          <select name="role" defaultValue={member.role}>
                            {roles.map((value) => (
                              <option key={value} value={value}>
                                {roleLabels[value]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          name="action"
                          value={active ? "set_role" : "reactivate"}
                        >
                          {active ? "Save role" : "Reactivate membership"}
                        </button>
                        {active && (
                          <button name="action" value="revoke">
                            Revoke access
                          </button>
                        )}
                      </fieldset>
                    </form>
                  ))}
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-labelledby="invitations-heading">
        <h2 id="invitations-heading">Invitations</h2>
        <p>
          Email delivery is disabled. Creating or rotating an invitation saves
          it without sending a message.
        </p>
        <form
          aria-label="Create invitation"
          onSubmit={(event) =>
            save(event, (values) => ({
              action: "issue",
              email: values.get("email"),
              role: values.get("role"),
            }))
          }
        >
          <fieldset disabled={locked}>
            <label>
              Recipient email{" "}
              <input name="email" type="email" required maxLength={254} />
            </label>
            <label>
              Invitation role{" "}
              <select name="role" defaultValue="driver">
                {roles
                  .filter((value) => canInviteRole(role, value))
                  .map((value) => (
                    <option key={value} value={value}>
                      {roleLabels[value]}
                    </option>
                  ))}
              </select>
            </label>
            <button>Create invitation</button>
          </fieldset>
        </form>
        {!invitations.length && <p>No invitations yet.</p>}
        <ul>
          {invitations.map((invite) => (
            <li key={invite.id}>
              <h3>{invite.email}</h3>
              <p>
                {isRole(invite.role) ? roleLabels[invite.role] : invite.role} ·{" "}
                {invite.state}
              </p>
              <p>
                Expiration{" "}
                <time dateTime={invite.expires_at}>
                  {new Date(invite.expires_at)
                    .toISOString()
                    .replace("T", " ")
                    .slice(0, 16)}{" "}
                  UTC
                </time>
              </p>
              {(invite.state === "Pending" || invite.state === "Expired") && (
                <form
                  aria-label={`Manage invitation for ${invite.email}`}
                  onSubmit={(event) =>
                    save(event, (values) => ({
                      action: values.get("action"),
                      invitationId: invite.id,
                    }))
                  }
                >
                  <fieldset disabled={locked}>
                    <button name="action" value="resend">
                      Resend invitation
                    </button>
                    <button name="action" value="cancel">
                      Cancel invitation
                    </button>
                  </fieldset>
                </form>
              )}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
