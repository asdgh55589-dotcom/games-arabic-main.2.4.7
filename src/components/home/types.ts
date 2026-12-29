/** أشكال بيانات الصفحة الرئيسية المشتركة بين شجرتي الديسكتوب والموبايل. */

export interface HomeSectionItem {
  id: string
  slug: string
  name: string
  nameEn: string
  key: string
  icon: string
  color: string
  order: number
}

export interface HomeTeamSummary {
  id: string
  slug: string
  name: string
  logoUrl: string
  bannerUrl: string
  modCount: number
}
