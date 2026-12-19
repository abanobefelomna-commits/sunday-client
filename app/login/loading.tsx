export default function LoginLoading() {
  return (
    <div className="wca-login-shell flex items-center justify-center p-0 sm:p-6 lg:p-8">
      <div className="w-full max-w-md lg:max-w-6xl lg:grid lg:grid-cols-12 rounded-none sm:rounded-[24px] overflow-hidden bg-white shadow-2xl animate-pulse">
        <div className="h-[296px] lg:h-auto lg:min-h-[680px] lg:col-span-5 bg-[#0F2557]/90" />
        <div className="lg:col-span-7 p-6 sm:p-10 lg:p-12 flex flex-col justify-center gap-6">
          <div className="h-8 w-44 rounded-full bg-[#E7EEFF]" />
          <div className="space-y-2.5">
            <div className="h-9 w-64 rounded-lg bg-[#E7EEFF]" />
            <div className="h-4 w-72 max-w-full rounded-lg bg-[#F0F3FF]" />
          </div>
          <div className="space-y-4">
            <div className="h-12 w-full rounded-xl bg-[#F0F3FF]" />
            <div className="h-12 w-full rounded-xl bg-[#F0F3FF]" />
            <div className="h-12 w-full rounded-full bg-[#B91C1C]/30" />
          </div>
        </div>
      </div>
    </div>
  );
}
