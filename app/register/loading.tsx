export default function RegisterLoading() {
  return (
    <div className="wca-signup-shell flex flex-col lg:flex-row">
      <aside className="hidden lg:flex lg:w-64 xl:w-72 shrink-0 bg-white/85 border-e border-[#BCC7DE]/50 p-4 animate-pulse">
        <div className="w-full space-y-4 pt-8">
          <div className="h-12 w-12 mx-auto rounded-full bg-[#FDE68A]/50" />
          <div className="h-5 w-40 mx-auto rounded bg-[#E7EEFF]" />
          <div className="h-10 w-full rounded-full bg-[#B91C1C]/25 mt-6" />
          <div className="h-10 w-full rounded-full bg-[#F0F3FF]" />
          <div className="h-10 w-full rounded-full bg-[#F0F3FF]" />
        </div>
      </aside>
      <div className="flex-1 flex flex-col min-w-0 animate-pulse">
        <div className="h-16 bg-white/75 border-b border-[#BCC7DE]/50" />
        <div className="max-w-6xl w-full mx-auto p-4 md:p-8 space-y-6">
          <div className="h-60 rounded-2xl bg-white/90 border border-[#BCC7DE]/50" />
          <div className="h-16 rounded-2xl bg-white/90 border border-[#BCC7DE]/50" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 h-96 rounded-2xl bg-white/90 border border-[#BCC7DE]/50" />
            <div className="lg:col-span-4 space-y-4">
              <div className="h-36 rounded-2xl bg-white/90 border border-[#BCC7DE]/50" />
              <div className="h-44 rounded-2xl bg-white/90 border border-[#BCC7DE]/50" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
