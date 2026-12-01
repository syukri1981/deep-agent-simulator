"use client";

import { useEffect } from "react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="grid min-h-[70dvh] place-items-center px-6 py-16">
      <div className="card max-w-md p-8 text-center">
        <p className="eyebrow">Something went wrong</p>
        <h1 className="mt-3 font-display text-2xl font-bold tracking-tight">The workspace could not be loaded</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
          The office data did not come back from the server. Your records are safe. Try again, and if it keeps
          happening, check that the database is running.
        </p>
        <button type="button" onClick={reset} className="btn btn-primary mt-6">
          Try again
        </button>
      </div>
    </div>
  );
}
