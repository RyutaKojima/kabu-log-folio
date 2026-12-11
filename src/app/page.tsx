export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center bg-slate-50 px-4 py-12 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800">
          <span
            className="h-2 w-2 rounded-full bg-emerald-500"
            aria-hidden="true"
          />
          セットアップ完了
        </div>

        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Kabu Log Folio
          <span className="ml-1.5 text-base font-medium text-slate-500 dark:text-slate-400">
            （仮）
          </span>
        </h1>

        <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
          株式の売買記録と保有銘柄を管理するための個人用Webアプリケーションです。
        </p>

        <dl className="mt-6 grid grid-cols-2 gap-3 border-t border-slate-100 pt-5 text-xs sm:text-sm dark:border-slate-800">
          <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
            <dt className="text-slate-500 dark:text-slate-400">
              フレームワーク
            </dt>
            <dd className="mt-1 font-semibold">Next.js / TS</dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
            <dt className="text-slate-500 dark:text-slate-400">スタイリング</dt>
            <dd className="mt-1 font-semibold">Tailwind CSS</dd>
          </div>
        </dl>
      </section>
    </main>
  );
}
