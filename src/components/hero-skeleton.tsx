/**
 * هيكل عظمي للبانر يطابق تخطيط البانر الحقيقي بنفس المقاسات،
 * عشان مفيش حاجة تتحرك لما البيانات توصل.
 */
export function HeroSkeleton() {
  return (
    <section className="relative w-full overflow-hidden bg-[#0b0c0f]" aria-hidden>
      <div className="relative h-[clamp(430px,64vh,560px)] w-full sm:h-[clamp(520px,76vh,760px)]">
        {/* خلفية البانر */}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,#15171c_0%,#101216_55%,#0a0b0e_100%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_74%_26%,rgba(255,255,255,0.055),transparent_62%)]" />
        {/* لمعة بطيئة بدل الوميض الحاد */}
        <div className="skeleton-sweep absolute inset-0 overflow-hidden" />

        {/* نفس التلاشي القصير اللي في البانر الحقيقي */}
        <div
          className="absolute inset-x-0 bottom-0 h-[150px] sm:h-[190px]"
          style={{
            background:
              'linear-gradient(to top, #0b0c0f 0%, rgba(11,12,15,0.9) 40%, rgba(11,12,15,0.5) 70%, transparent 100%)',
          }}
        />

        {/* المحتوى النصي بنفس المحاذاة والمقاسات */}
        <div className="absolute inset-0 flex items-end">
          <div className="w-full px-6 pb-16 sm:px-10 sm:pb-20 lg:px-16">
            <div className="max-w-[840px]">
              <div className="h-7 w-[64%] rounded-md bg-white/[0.11] sm:h-11" />
              <div className="mt-2.5 h-7 w-[42%] rounded-md bg-white/[0.09] sm:mt-3 sm:h-11" />

              <div className="mt-3 h-3 w-[54%] rounded bg-white/[0.07] sm:mt-4 sm:h-3.5" />
              <div className="mt-2 h-3 w-[38%] rounded bg-white/[0.06] sm:h-3.5" />

              {/* سطر البيانات: خمس خانات بأيقوناتها */}
              <div className="mt-4 flex flex-wrap items-center gap-x-3.5 gap-y-2 sm:mt-5">
                {[64, 92, 78, 70, 86].map((w, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <div className="h-3 w-3 rounded-sm bg-white/[0.12]" />
                    <div className="h-3 rounded bg-white/[0.08]" style={{ width: w }} />
                  </div>
                ))}
              </div>

              {/* الزر */}
              <div className="mt-4 h-11 w-[136px] rounded-full bg-white/[0.12] sm:mt-5 sm:h-[46px]" />
            </div>
          </div>
        </div>

        {/* النقاط يمين تحت */}
        <div className="absolute bottom-5 right-6 flex items-center gap-2 sm:bottom-6 sm:right-10 lg:right-16" dir="ltr">
          <div className="h-3 w-10 rounded-full bg-white/[0.12]" />
          <div className="h-1.5 w-1.5 rounded-full bg-white/[0.14]" />
          <div className="h-1.5 w-1.5 rounded-full bg-white/[0.14]" />
        </div>
      </div>
    </section>
  )
}
