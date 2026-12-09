"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import type { Operator } from "@/modules/organizations/operators";
import type { Member } from "@/modules/organizations/people";

export default function OperatorDirectory({
  organizationId,
  href,
  operators,
  activeMembers,
}: {
  organizationId: string;
  href: string;
  operators: Operator[];
  activeMembers: Pick<Member, "user_id" | "email">[];
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{
    form: string;
    message: string;
    error?: boolean;
  }>();
  const locked = pending || refreshing;

  async function save(
    event: FormEvent<HTMLFormElement>,
    action: string,
    operator?: Operator,
  ) {
    event.preventDefault();
    if (locked) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = fields.get("name");
    const memberId = fields.get("member") || null;
    const reason = fields.get("reason");
    const formId = operator ? `${operator.id}-${action}` : "create";
    const changed =
      action === "retire" ||
      (action === "rename" &&
        typeof name === "string" &&
        name.trim() !== operator?.name) ||
      (action === "link" && memberId !== operator?.member_user_id);
    if (changed && (typeof reason !== "string" || !reason.trim())) {
      setFeedback({
        form: formId,
        message: "Enter a reason for this change.",
        error: true,
      });
      form.querySelector("textarea")?.focus();
      return;
    }
    setPending(true);
    setFeedback(undefined);
    try {
      const response = await fetch(
        `/api/organizations/${organizationId}/operators`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            operatorId: operator?.id,
            name,
            memberId,
            reason: reason ?? undefined,
          }),
        },
      );
      const result = await response.json();
      if (!response.ok) {
        setFeedback({
          form: formId,
          message: result.error ?? "Unable to save the operator.",
          error: true,
        });
        return;
      }
      form.reset();
      setFeedback({ form: formId, message: result.message });
      startRefresh(() => router.refresh());
    } catch {
      setFeedback({
        form: formId,
        message:
          "Unable to save the operator. Refresh the directory and try again.",
        error: true,
      });
    } finally {
      setPending(false);
    }
  }

  function errorFor(form: string) {
    return feedback?.form === form && feedback.error ? (
      <p role="alert">{feedback.message}</p>
    ) : null;
  }

  const active = operators.filter((operator) => !operator.archived_at);
  const retired = operators.filter((operator) => operator.archived_at);
  return (
    <>
      <p role="status">
        {locked
          ? "Saving operator…"
          : feedback?.error
            ? null
            : feedback?.message}
      </p>
      <form
        aria-label="Create operator"
        onSubmit={(event) => save(event, "create")}
      >
        <fieldset disabled={locked}>
          <legend>Create operator</legend>
          <p>Operators can be added without a member account.</p>
          <label htmlFor="new-operator-name">Operator name</label>
          <input id="new-operator-name" name="name" maxLength={200} required />
          <button>Create operator</button>
          {errorFor("create")}
        </fieldset>
      </form>
      <section aria-labelledby="active-operators">
        <h2 id="active-operators">Active operators</h2>
        {!active.length && <p>No active operators.</p>}
        <ul>
          {active.map((operator) => {
            const linked = activeMembers.find(
              (member) => member.user_id === operator.member_user_id,
            );
            const linkable = activeMembers.filter(
              (member) =>
                !active.some(
                  (other) =>
                    other.id !== operator.id &&
                    other.member_user_id === member.user_id,
                ),
            );
            return (
              <li key={operator.id}>
                <h3>{operator.name}</h3>
                <p>
                  {operator.member_user_id
                    ? `Linked member: ${linked?.email ?? operator.member_user_id}`
                    : "No linked member"}
                </p>
                <p>
                  <Link
                    href={`${href}?history=${operator.id}`}
                    aria-label={`Identity history for ${operator.name}`}
                  >
                    Identity history
                  </Link>
                </p>
                <details>
                  <summary>Manage operator</summary>
                  <form
                    key={`name-${operator.name}`}
                    aria-label="Correct name"
                    onSubmit={(event) => save(event, "rename", operator)}
                  >
                    <fieldset disabled={locked}>
                      <legend>Correct name</legend>
                      <label htmlFor={`name-${operator.id}`}>
                        Operator name
                      </label>
                      <input
                        id={`name-${operator.id}`}
                        name="name"
                        maxLength={200}
                        defaultValue={operator.name}
                        required
                      />
                      <label>
                        Reason for correction
                        <textarea name="reason" maxLength={1000} />
                      </label>
                      <button>Save name</button>
                      {errorFor(`${operator.id}-rename`)}
                    </fieldset>
                  </form>
                  <form
                    key={`member-${operator.member_user_id ?? "unlinked"}`}
                    aria-label="Link a member"
                    onSubmit={(event) => save(event, "link", operator)}
                  >
                    <fieldset disabled={locked}>
                      <legend>Link a member</legend>
                      <label htmlFor={`member-${operator.id}`}>
                        Member account
                      </label>
                      <select
                        id={`member-${operator.id}`}
                        name="member"
                        defaultValue={operator.member_user_id ?? ""}
                      >
                        <option value="">No linked member</option>
                        {linkable.map((member) => (
                          <option key={member.user_id} value={member.user_id}>
                            {member.email ?? `Account ${member.user_id}`}
                          </option>
                        ))}
                      </select>
                      <label>
                        Reason for link change
                        <textarea name="reason" maxLength={1000} />
                      </label>
                      <button>Save member link</button>
                      {errorFor(`${operator.id}-link`)}
                    </fieldset>
                  </form>
                  <form
                    aria-label="Retire operator"
                    onSubmit={(event) => save(event, "retire", operator)}
                  >
                    <fieldset disabled={locked}>
                      <legend>Retire operator</legend>
                      <p>
                        Close any active vehicle assignments first. Retirement
                        removes the member link and preserves history.
                      </p>
                      <label>
                        Reason for retirement
                        <textarea name="reason" maxLength={1000} required />
                      </label>
                      <button>Retire operator</button>
                      {errorFor(`${operator.id}-retire`)}
                    </fieldset>
                  </form>
                </details>
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-labelledby="retired-operators">
        <h2 id="retired-operators">Retired operators</h2>
        {!retired.length && <p>No retired operators.</p>}
        <ul>
          {retired.map((operator) => (
            <li key={operator.id}>
              <h3>{operator.name}</h3>
              <Link
                href={`${href}?history=${operator.id}`}
                aria-label={`Identity history for ${operator.name}`}
              >
                Identity history
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
