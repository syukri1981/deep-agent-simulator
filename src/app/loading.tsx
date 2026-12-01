export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8 lg:py-12" role="status" aria-label="Loading">
      <div className="h-3 w-28 animate-pulse rounded-full bg-line" />
      <div className="mt-4 h-9 w-72 max-w-full animate-pulse rounded-xl bg-line" />
      <div className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-2xl bg-surface" />
        ))}
      </div>
      <div className="mt-6 space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-36 animate-pulse rounded-2xl bg-surface" />
        ))}
      </div>
    </div>
  );
}
