"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AuthFields } from "@/app/auth/auth-form";
import { authenticateForInvitation } from "@/modules/auth/actions";
import {
  isInvitationToken,
  unavailableInvitation,
} from "@/modules/organizations/people";

export default function AcceptInvitation({ signedIn }: { signedIn: boolean }) {
  const router = useRouter();
  const token = useRef<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    // Wait for Next's history patch so both the address bar and its router state
    // discard the fragment. Auth rerenders can otherwise restore the old URL.
    queueMicrotask(() => {
      const fragment = window.location.hash.slice(1);
      if (isInvitationToken(fragment)) token.current = fragment;
      if (fragment)
        window.history.replaceState(null, "", window.location.pathname);
    });
  }, [signedIn]);

  async function accept() {
    if (!token.current) {
      setError(unavailableInvitation);
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.current }),
      });
      if (response.status === 401) router.refresh();
      if (response.status === 400 || response.status === 403) {
        setError(unavailableInvitation);
        return;
      }
      if (!response.ok) throw new Error();
      const { path } = await response.json();
      token.current = null;
      window.location.replace(path);
    } catch {
      setError(
        "Unable to accept the invitation right now. Try again or reopen your invitation link.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      <h1>Accept an organization invitation</h1>
      {signedIn ? (
        <>
          <p>
            Use the account with the confirmed email address that received the
            invitation.
          </p>
          <button type="button" disabled={submitting} onClick={accept}>
            {submitting ? "Accepting…" : "Accept invitation"}
          </button>
          <p>
            Using a different account?{" "}
            <Link href="/account">Switch accounts</Link>, then reopen the
            original invitation link.
          </p>
        </>
      ) : (
        <>
          <p>
            Sign in or create an account with the email address that received
            the invitation. If you need to confirm your email, reopen the
            original invitation link after confirmation.
          </p>
          <AuthFields submit={authenticateForInvitation} />
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
