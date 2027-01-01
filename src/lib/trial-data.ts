import type { Author, ModSummary } from '@/lib/types'
import { TRIAL_ART_SHOTS } from '@/lib/trial-art'

/**
 * بيانات تجريبية (fixture) لمراجعة التصميم فقط.
 *
 * الغرض: تعبئة كل قسم منصة بعشرة تعريبات ببيانات كاملة (لا حقول فاضية) حتى
 * يُراجع التصميم على محتوى حقيقي الشكل بدل ستة صفوف.
 *
 * لا تلمس قاعدة البيانات إطلاقاً: كل ما في هذا الملف يُبنى في الذاكرة ويُحقن
 * في مسارات القراءة فقط (الرئيسية + قائمة التعريبات) عند TRIAL_MODE = true.
 * إرجاعه إلى false يعيد الموقع لقراءة قاعدة البيانات كما هي.
 */
export const TRIAL_MODE = process.env.TRIAL_MODE === 'true'


const TEAMS = [
  'فريق الترجمة العربية',
  'استوديو النور للتعريب',
  'فريق عرب جيمز',
  'خزانة التعريب',
  'فريق بيكسل العربية',
]

const TAG_SETS = [
  'قوائم, حوارات, ترجمة كاملة',
  'قوائم, نصوص, واجهة',
  'حوارات, مشاهد سينمائية, خط عربي',
  'ترجمة كاملة, مراجعة لغوية',
  'قوائم, مهام, رسائل',
]

const SUMMARIES = [
  'ترجمة عربية كاملة للقوائم والحوارات والنصوص، مع دعم كامل للخط العربي وضبط حجمه داخل اللعبة.',
  'تعريب شامل يغطي القوائم والرسائل والمهام الجانبية، مع مراجعة لغوية نهائية قبل النشر.',
  'ترجمة احترافية للحوارات والمشاهد السينمائية، مع الحفاظ على أسماء الشخصيات كما وردت في النسخة الأصلية.',
  'تعريب كامل للواجهة والنصوص، ومُختبَر على أحدث إصدار من اللعبة قبل الإصدار.',
  'ترجمة عربية للمهام والقوائم، مع تحديث مستمر يواكب تصحيحات اللعبة الرسمية.',
]

const VERSIONS = ['1.0.0', '1.2.0', '2.0.1', '1.4.2', '3.1.0']

const AVATAR_REAL =
  'https://lh3.googleusercontent.com/a/ACg8ocLt5gzMs5Gt-m21m0egXDgbcmgtpmZtYHNi96woxu9isbJI9IY=s96-c'

const AUTHORS: Author[] = [
  {
    id: 'trial-author-1',
    username: '11111168461zzzzxxxx',
    displayName: 'Games Arabic',
    avatarUrl: AVATAR_REAL,
    bannerUrl: null,
    bio: 'فريق تعريب متخصص في ألعاب الكمبيوتر والكونسول بترجمة عربية كاملة ومراجعة لغوية قبل النشر.',
    role: 'publisher',
    tier: 1,
    specialRoles: '',
    qualityScore: 12,
    joinedAt: '2026-09-05T18:24:28.103Z',
    publishedCount: 18,
  },
  {
    id: 'trial-author-2',
    username: 'alnoor-studio',
    displayName: 'استوديو النور',
    avatarUrl: '/trial/av-2.png',
    bannerUrl: null,
    bio: 'استوديو مستقل يعمل على تعريب ألعاب الأدوار والقصص، مع اهتمام خاص بالخط العربي وضبط حجمه.',
    role: 'creator',
    tier: 3,
    specialRoles: 'team',
    qualityScore: 84,
    joinedAt: '2026-03-14T10:02:00.000Z',
    publishedCount: 18,
  },
  {
    id: 'trial-author-3',
    username: 'arabic-vault',
    displayName: 'خزانة التعريب',
    avatarUrl: '/trial/av-1.png',
    bannerUrl: null,
    bio: 'أرشيف تعريبات عربية مجانية لألعاب قديمة وحديثة، محدَّث باستمرار مع كل إصدار.',
    role: 'creator',
    tier: 2,
    specialRoles: '',
    qualityScore: 61,
    joinedAt: '2026-05-21T08:40:00.000Z',
    publishedCount: 18,
  },
  {
    id: 'trial-author-4',
    username: 'pixel-arabia',
    displayName: 'بيكسل العربية',
    avatarUrl: '/trial/av-4.png',
    bannerUrl: null,
    bio: 'فريق صغير متخصص في ألعاب الأكشن والسباقات، ترجمة دقيقة للمصطلحات وأسماء الشخصيات.',
    role: 'publisher',
    tier: 2,
    specialRoles: '',
    qualityScore: 47,
    joinedAt: '2026-06-02T13:15:00.000Z',
    publishedCount: 18,
  },
  {
    id: 'trial-author-5',
    username: 'sahar-translator',
    displayName: 'سحر',
    avatarUrl: '/trial/av-3.png',
    bannerUrl: null,
    bio: 'مترجمة مستقلة تعمل على الحوارات والمشاهد السينمائية في ألعاب المغامرات.',
    role: 'creator',
    tier: 1,
    specialRoles: '',
    qualityScore: 35,
    joinedAt: '2026-08-19T19:05:00.000Z',
    publishedCount: 18,
  },
]

interface TrialGame {
  name: string
  series?: string
}

const GAMES: Record<string, TrialGame[]> = {
  PC: [
    { name: 'The Witcher 3: Wild Hunt', series: 'The Witcher' },
    { name: 'Cyberpunk 2077' },
    { name: 'Skyrim Special Edition', series: 'The Elder Scrolls' },
    { name: 'Grand Theft Auto V', series: 'GTA' },
    { name: 'Red Dead Redemption 2', series: 'Red Dead' },
    { name: 'Dark Souls III', series: 'Dark Souls' },
    { name: 'Elden Ring' },
    { name: 'Hogwarts Legacy' },
    { name: 'Assassin’s Creed Origins', series: 'Assassin’s Creed' },
    { name: 'Baldur’s Gate 3' },
    { name: 'Portal 2' },
    { name: 'Half-Life 2' },
    { name: 'Disco Elysium' },
    { name: 'Hollow Knight' },
    { name: 'The Witcher 2: Assassins of Kings', series: 'The Witcher' },
    { name: 'Fallout: New Vegas', series: 'Fallout' },
    { name: 'Mass Effect Legendary Edition', series: 'Mass Effect' },
    { name: 'Cities: Skylines II' },
    { name: 'Total War: Warhammer III', series: 'Total War' },
    { name: 'Valheim' },
    { name: 'Hades' },
    { name: 'Ori and the Will of the Wisps', series: 'Ori' },
    { name: 'Subnautica' },
    { name: 'Divinity: Original Sin 2', series: 'Divinity' },
    { name: 'Sekiro: Shadows Die Twice' },
  ],
  PS5: [
    { name: 'God of War Ragnarök', series: 'God of War' },
    { name: 'Marvel’s Spider-Man 2', series: 'Spider-Man' },
    { name: 'Horizon Forbidden West', series: 'Horizon' },
    { name: 'Demon’s Souls' },
    { name: 'Returnal' },
    { name: 'Ratchet & Clank: Rift Apart', series: 'Ratchet & Clank' },
    { name: 'Ghost of Tsushima Director’s Cut', series: 'Ghost of Tsushima' },
    { name: 'The Last of Us Part I', series: 'The Last of Us' },
    { name: 'Final Fantasy XVI', series: 'Final Fantasy' },
    { name: 'Resident Evil 4 Remake', series: 'Resident Evil' },
    { name: 'Astro Bot' },
    { name: 'Helldivers 2' },
    { name: 'Spider-Man: Miles Morales', series: 'Spider-Man' },
    { name: 'Gran Turismo 7', series: 'Gran Turismo' },
    { name: 'Deathloop' },
    { name: 'Stellar Blade' },
    { name: 'Rise of the Ronin' },
    { name: 'Silent Hill 2 Remake', series: 'Silent Hill' },
    { name: 'Black Myth: Wukong' },
    { name: 'Like a Dragon: Infinite Wealth', series: 'Like a Dragon' },
    { name: 'Persona 3 Reload', series: 'Persona' },
    { name: 'Metaphor: ReFantazio' },
    { name: 'Sackboy: A Big Adventure' },
    { name: 'Final Fantasy VII Remake Intergrade', series: 'Final Fantasy' },
    { name: 'Elden Ring' },
  ],
  PS4: [
    { name: 'God of War (2018)', series: 'God of War' },
    { name: 'The Last of Us Part II', series: 'The Last of Us' },
    { name: 'Bloodborne' },
    { name: 'Uncharted 4: A Thief’s End', series: 'Uncharted' },
    { name: 'Marvel’s Spider-Man', series: 'Spider-Man' },
    { name: 'Ghost of Tsushima', series: 'Ghost of Tsushima' },
    { name: 'Days Gone' },
    { name: 'Horizon Zero Dawn', series: 'Horizon' },
    { name: 'Persona 5 Royal', series: 'Persona' },
    { name: 'Sekiro: Shadows Die Twice' },
    { name: 'Detroit: Become Human' },
    { name: 'Death Stranding' },
    { name: 'Nier: Automata', series: 'Nier' },
    { name: 'Final Fantasy VII Remake', series: 'Final Fantasy' },
    { name: 'Resident Evil 2 Remake', series: 'Resident Evil' },
    { name: 'Yakuza 0', series: 'Yakuza' },
    { name: 'inFAMOUS Second Son', series: 'inFAMOUS' },
    { name: 'Until Dawn' },
    { name: 'Crash Bandicoot N. Sane Trilogy', series: 'Crash Bandicoot' },
    { name: 'The Last Guardian' },
    { name: 'Metal Gear Solid V: The Phantom Pain', series: 'Metal Gear' },
    { name: 'Judgment' },
    { name: 'Uncharted: The Lost Legacy', series: 'Uncharted' },
    { name: 'Ratchet & Clank (2016)', series: 'Ratchet & Clank' },
    { name: 'Shadow of the Colossus (2018)', series: 'Shadow of the Colossus' },
  ],
  PS3: [
    { name: 'The Last of Us', series: 'The Last of Us' },
    { name: 'Uncharted 3: Drake’s Deception', series: 'Uncharted' },
    { name: 'God of War III', series: 'God of War' },
    { name: 'Gran Turismo 6', series: 'Gran Turismo' },
    { name: 'inFAMOUS 2', series: 'inFAMOUS' },
    { name: 'Killzone 3', series: 'Killzone' },
    { name: 'Metal Gear Solid 4: Guns of the Patriots', series: 'Metal Gear' },
    { name: 'Red Dead Redemption', series: 'Red Dead' },
    { name: 'Batman: Arkham City', series: 'Batman Arkham' },
    { name: 'Demon’s Souls' },
    { name: 'Uncharted 2: Among Thieves', series: 'Uncharted' },
    { name: 'LittleBigPlanet 2', series: 'LittleBigPlanet' },
    { name: 'Heavy Rain' },
    { name: 'Beyond: Two Souls' },
    { name: 'Journey' },
    { name: 'Dark Souls', series: 'Dark Souls' },
    { name: 'Ni no Kuni: Wrath of the White Witch', series: 'Ni no Kuni' },
    { name: 'Dragon’s Dogma' },
    { name: 'Tomb Raider (2013)', series: 'Tomb Raider' },
    { name: 'BioShock Infinite', series: 'BioShock' },
    { name: 'Dead Space 2', series: 'Dead Space' },
    { name: 'Mass Effect 3', series: 'Mass Effect' },
    { name: 'Max Payne 3', series: 'Max Payne' },
    { name: 'God of War: Ascension', series: 'God of War' },
    { name: 'Gran Turismo 5', series: 'Gran Turismo' },
  ],
  PS2: [
    { name: 'Shadow of the Colossus', series: 'Shadow of the Colossus' },
    { name: 'God of War II', series: 'God of War' },
    { name: 'Grand Theft Auto: San Andreas', series: 'GTA' },
    { name: 'Resident Evil 4', series: 'Resident Evil' },
    { name: 'Metal Gear Solid 3: Snake Eater', series: 'Metal Gear' },
    { name: 'Final Fantasy X', series: 'Final Fantasy' },
    { name: 'Ico' },
    { name: 'Okami' },
    { name: 'Kingdom Hearts II', series: 'Kingdom Hearts' },
    { name: 'Devil May Cry 3', series: 'Devil May Cry' },
    { name: 'Grand Theft Auto: Vice City', series: 'GTA' },
    { name: 'Metal Gear Solid 2: Sons of Liberty', series: 'Metal Gear' },
    { name: 'Final Fantasy XII', series: 'Final Fantasy' },
    { name: 'Jak and Daxter: The Precursor Legacy', series: 'Jak and Daxter' },
    { name: 'Sly Cooper and the Thievius Raccoonus', series: 'Sly Cooper' },
    { name: 'Prince of Persia: The Sands of Time', series: 'Prince of Persia' },
    { name: 'Silent Hill 2', series: 'Silent Hill' },
    { name: 'Tekken 5', series: 'Tekken' },
    { name: 'Soulcalibur II', series: 'Soulcalibur' },
    { name: 'Burnout 3: Takedown', series: 'Burnout' },
    { name: 'Need for Speed: Most Wanted', series: 'Need for Speed' },
    { name: 'God Hand' },
    { name: 'Ratchet & Clank: Going Commando', series: 'Ratchet & Clank' },
    { name: 'Kingdom Hearts', series: 'Kingdom Hearts' },
    { name: 'Dragon Quest VIII', series: 'Dragon Quest' },
  ],
  PS1: [
    { name: 'Final Fantasy VII', series: 'Final Fantasy' },
    { name: 'Metal Gear Solid', series: 'Metal Gear' },
    { name: 'Crash Bandicoot 3: Warped', series: 'Crash Bandicoot' },
    { name: 'Resident Evil 2', series: 'Resident Evil' },
    { name: 'Silent Hill', series: 'Silent Hill' },
    { name: 'Castlevania: Symphony of the Night', series: 'Castlevania' },
    { name: 'Spyro 2: Gateway to Glimmer', series: 'Spyro' },
    { name: 'Tekken 3', series: 'Tekken' },
    { name: 'Chrono Cross', series: 'Chrono' },
    { name: 'Tomb Raider II', series: 'Tomb Raider' },
    { name: 'Final Fantasy IX', series: 'Final Fantasy' },
    { name: 'Final Fantasy VIII', series: 'Final Fantasy' },
    { name: 'Resident Evil 3: Nemesis', series: 'Resident Evil' },
    { name: 'Crash Team Racing', series: 'Crash Bandicoot' },
    { name: 'Spyro the Dragon', series: 'Spyro' },
    { name: 'MediEvil' },
    { name: 'Syphon Filter' },
    { name: 'Parasite Eve' },
    { name: 'Vagrant Story' },
    { name: 'The Legend of Dragoon' },
    { name: 'Dino Crisis' },
    { name: 'Tony Hawk’s Pro Skater 2', series: 'Tony Hawk' },
    { name: 'Gran Turismo 2', series: 'Gran Turismo' },
    { name: 'Ape Escape' },
    { name: 'Crash Bandicoot' },
  ],
  NS: [
    { name: 'The Legend of Zelda: Breath of the Wild', series: 'Zelda' },
    { name: 'Super Mario Odyssey', series: 'Super Mario' },
    { name: 'Xenoblade Chronicles 3', series: 'Xenoblade' },
    { name: 'Fire Emblem: Three Houses', series: 'Fire Emblem' },
    { name: 'Animal Crossing: New Horizons', series: 'Animal Crossing' },
    { name: 'Metroid Dread', series: 'Metroid' },
    { name: 'Splatoon 3', series: 'Splatoon' },
    { name: 'Mario Kart 8 Deluxe', series: 'Mario Kart' },
    { name: 'Pikmin 4', series: 'Pikmin' },
    { name: 'Bayonetta 3', series: 'Bayonetta' },
    { name: 'Super Smash Bros. Ultimate', series: 'Super Smash Bros.' },
    { name: 'Pokémon Legends: Arceus', series: 'Pokémon' },
    { name: 'Pokémon Scarlet and Violet', series: 'Pokémon' },
    { name: 'Luigi’s Mansion 3', series: 'Luigi’s Mansion' },
    { name: 'Kirby and the Forgotten Land', series: 'Kirby' },
    { name: 'Octopath Traveler II', series: 'Octopath Traveler' },
    { name: 'Triangle Strategy' },
    { name: 'Dragon Quest XI S', series: 'Dragon Quest' },
    { name: 'Monster Hunter Rise', series: 'Monster Hunter' },
    { name: 'Astral Chain' },
    { name: 'Paper Mario: The Origami King', series: 'Paper Mario' },
    { name: 'Sea of Stars' },
    { name: 'Mario + Rabbids Sparks of Hope', series: 'Mario + Rabbids' },
    { name: 'Hyrule Warriors: Age of Calamity', series: 'Zelda' },
    { name: 'Live A Live' },
  ],
  X360: [
    { name: 'Halo 3', series: 'Halo' },
    { name: 'Gears of War 2', series: 'Gears of War' },
    { name: 'Mass Effect 2', series: 'Mass Effect' },
    { name: 'Red Dead Redemption', series: 'Red Dead' },
    { name: 'Batman: Arkham Asylum', series: 'Batman Arkham' },
    { name: 'Forza Motorsport 4', series: 'Forza' },
    { name: 'Alan Wake' },
    { name: 'Fable II', series: 'Fable' },
    { name: 'BioShock', series: 'BioShock' },
    { name: 'Assassin’s Creed II', series: 'Assassin’s Creed' },
    { name: 'Halo: Reach', series: 'Halo' },
    { name: 'Gears of War 3', series: 'Gears of War' },
    { name: 'Dragon Age: Origins', series: 'Dragon Age' },
    { name: 'The Elder Scrolls IV: Oblivion', series: 'The Elder Scrolls' },
    { name: 'Fallout 3', series: 'Fallout' },
    { name: 'Dead Space', series: 'Dead Space' },
    { name: 'Call of Duty 4: Modern Warfare', series: 'Call of Duty' },
    { name: 'Battlefield 3', series: 'Battlefield' },
    { name: 'Borderlands 2', series: 'Borderlands' },
    { name: 'Mirror’s Edge' },
    { name: 'Darksiders II', series: 'Darksiders' },
    { name: 'Spec Ops: The Line' },
    { name: 'Mass Effect 3', series: 'Mass Effect' },
    { name: 'Halo 4', series: 'Halo' },
    { name: 'Forza Horizon', series: 'Forza' },
  ],
  ANDROID: [
    { name: 'Genshin Impact' },
    { name: 'PUBG Mobile' },
    { name: 'Call of Duty: Mobile', series: 'Call of Duty' },
    { name: 'Stardew Valley' },
    { name: 'Dead Cells' },
    { name: 'Minecraft' },
    { name: 'Clash of Clans' },
    { name: 'Brawl Stars' },
    { name: 'Monument Valley 2', series: 'Monument Valley' },
    { name: 'Alto’s Odyssey', series: 'Alto’s' },
    { name: 'Honkai: Star Rail' },
    { name: 'Free Fire' },
    { name: 'Mobile Legends: Bang Bang' },
    { name: 'Asphalt 9: Legends', series: 'Asphalt' },
    { name: 'Sky: Children of the Light' },
    { name: 'Slay the Spire' },
    { name: 'Terraria' },
    { name: 'Vampire Survivors' },
    { name: 'Kingdom Rush' },
    { name: 'Alto’s Adventure', series: 'Alto’s' },
    { name: 'Monument Valley', series: 'Monument Valley' },
    { name: 'The Room Three', series: 'The Room' },
    { name: 'Roblox' },
    { name: 'Among Us' },
    { name: 'Clash Royale' },
  ],
}

export const TRIAL_PLATFORM_KEYS = Object.keys(GAMES)

function slugify(value: string, platform: string): string {
  const base = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${base}-${platform.toLowerCase()}`
}

const DAY = 86_400_000
const BASE = Date.UTC(2026, 7, 4) // 4 أغسطس 2026

function buildPlatform(platform: string, games: TrialGame[], platformIndex: number): ModSummary[] {
  return games.map((game, i) => {
    const seed = platformIndex * 25 + i
    let createdAt = new Date(BASE + (platformIndex * 3 + i * 9) * DAY)
    let updatedAt = new Date(createdAt.getTime() + (5 + i) * DAY)
    // حالات جاهزة للمراجعة البصرية: كل قسم فيه صف جديد، وصف محدّث، وصفوف مميز/رائج/شائع
    const NOW_MS = Date.now()
    const HOUR = 60 * 60 * 1000
    if (i === 0) createdAt = new Date(NOW_MS - 6 * HOUR) // جديد
    if (i === 1) updatedAt = new Date(NOW_MS - 5 * HOUR) // محدّث
    let featuredLevel: number | null = null
    let featuredUntil: Date | null = null
    let trendingUntil: Date | null = null
    let popularUntil: Date | null = null
    if (i === 2) {
      featuredLevel = 1
      featuredUntil = new Date(NOW_MS + 7 * DAY)
    }
    if (i === 3) trendingUntil = new Date(NOW_MS + 7 * DAY)
    if (i === 4) popularUntil = new Date(NOW_MS + 7 * DAY)
    const downloads = Math.max(240, 5200 - i * 165 + platformIndex * 45)
    const views = downloads * 6 + 420
    const endorsements = Math.round(downloads / 14)
    const author = AUTHORS[seed % AUTHORS.length]
    // صور حقيقية: الغلاف الرسمي للعبة نفسها، ثم لقطات من اللعبة حيث تتوفر.
    const artKey = `${platformIndex}-${i}`
    const image = `/trial/real/${artKey}-c.jpg`
    const extraShots = TRIAL_ART_SHOTS[artKey] ?? 0
    const cardShots = [
      image,
      ...Array.from({ length: extraShots }, (_, k) => `/trial/real/${artKey}-s${k + 1}.jpg`),
    ]
    const gallery = cardShots.join(',')

    return {
      id: `trial-${platform.toLowerCase()}-${i}`,
      slug: slugify(game.name, platform),
      name: game.name,
      headline: `الترجمة العربية الكاملة للعبة ${game.name}`,
      summary: SUMMARIES[seed % SUMMARIES.length],
      thumbnailUrl: image,
      imageUrl: image,
      galleryUrls: cardShots.join(','),
      version: VERSIONS[i % VERSIONS.length],
      fileSize: `MB ${180 + i * 35}`,
      fileFormat: i % 3 === 0 ? 'rar' : 'zip',
      downloads,
      endorsements,
      views,
      comments: Math.round(downloads / 60),
      rating: Number((4.9 - i * 0.06).toFixed(1)),
      ratingCount: Math.max(28, 420 - i * 15),
      tags: TAG_SETS[seed % TAG_SETS.length],
      series: game.series ?? '',
      translationTeam: TEAMS[seed % TEAMS.length],
      translationType: 'unofficial',
      isOriginalWork: true,
      originalSource: null,
      originalAuthor: null,
      isFeatured: i === 0,
      isTrending: i < 2,
      isLatest: i < 3,
      featuredLevel,
      featuredUntil,
      trendingUntil,
      popularUntil,
      hiddenBadges: '',
      scheduledAt: null,
      workflowStatus: 'PUBLISHED',
      releaseDate: createdAt,
      updatedAt,
      createdAt,
      author,
      game: { name: game.name, slug: slugify(game.name, platform), platform },
      category: { id: 'trial-category', name: 'Gameplay', slug: 'gameplay' },
    } satisfies ModSummary
  })
}

export const TRIAL_BY_PLATFORM: Record<string, ModSummary[]> = Object.fromEntries(
  Object.entries(GAMES).map(([platform, games], platformIndex) => [
    platform,
    buildPlatform(platform, games, platformIndex),
  ]),
)

export const TRIAL_ALL: ModSummary[] = Object.values(TRIAL_BY_PLATFORM).flat()

export const TRIAL_STATS = {
  games: TRIAL_ALL.length,
  mods: TRIAL_ALL.length,
  downloads: TRIAL_ALL.reduce((sum, m) => sum + m.downloads, 0),
  endorsements: TRIAL_ALL.reduce((sum, m) => sum + m.endorsements, 0),
}

/** بحث سريع عن صف تجريبي بالـ slug (تفاصيل الصفحة الداخلية). */
export function findTrialMod(slug: string): ModSummary | undefined {
  return TRIAL_ALL.find((m) => m.slug === slug)
}

/**
 * صفحة التفاصيل لصف تجريبي: نفس حقول الكارت + الوصف والدليل والملفات
 * حتى تُفتح البطاقة وصفحة التعريب ببيانات كاملة بدل 404.
 */
export function buildTrialDetail(mod: ModSummary) {
  const team = mod.translationTeam
  const description = [
    `## عن التعريب\n\n${mod.summary}`,
    `يغطي هذا التعريب ${mod.game.name} بالكامل: القوائم، الحوارات، النصوص داخل اللعبة، رسائل المهام، والمشاهد السينمائية. راجعنا الترجمة لغوياً قبل النشر وتأكدنا من ثبات المصطلحات وأسماء الشخصيات والأماكن عبر كل الفصول.`,
    `## ما الذي يشمله التعريب\n\n- القوائم والواجهة وكل الرسائل النظامية\n- الحوارات والمهام الرئيسية والجانبية\n- النصوص داخل العناصر والأدوات\n- المشاهد السينمائية والترجمات المصاحبة\n\nالخط العربي مضبوط الحجم ومختبر على دقة 1080p و1440p.`,
    `## ملاحظات\n\nالتعريب ${mod.translationType === 'official' ? 'رسمي وصادر بالاتفاق مع الفريق الأصلي' : 'غير رسمي ومجاني، أُعد بمجهود الفريق دون صلة رسمية بمطور اللعبة'}. يُفضّل قراءة ملف التعليمات قبل التثبيت، والاحتفاظ بنسخة من الملفات الأصلية.`,
  ].join('\n\n')

  const installGuide = [
    `## خطوات التثبيت\n\n1. حمّل الملف المضغوط من قسم الملفات (${mod.fileFormat}).\n2. فك الضغط في مجلد اللعبة مع الاحتفاظ بنسخة احتياطية من الملفات الأصلية.\n3. شغّل اللعبة واختر اللغة العربية من إعدادات اللغة إن ظهر الخيار.\n4. إن لم يظهر الخيار، أعد تشغيل اللعبة مرة واحدة بعد التثبيت.\n\n## إزالة التعريب\n\nاستبدل الملفات من النسخة الاحتياطية أو تحقق من ملفات اللعبة عبر المنصة.`,
  ].join('\n')

  const art = mod.imageUrl
  // The titled cover is for cards and the grid only. Detail surfaces get the
  // title-less plate: a wide one behind the copy and a 2:3 one for the poster
  // slot, so a cropped half-word never shows.
  const plateWide = art
  const plateTall = art

  return {
    ...mod,
    imageUrl: plateWide,
    thumbnailUrl: plateTall,
    description,
    changelog: null,
    installGuide,
    arabicTitle: mod.name,
    translationScope: 'القوائم، الحوارات، النصوص، المهام، المشاهد السينمائية',
    compatibility: `متوافق مع ${mod.game.name} — الإصدار ${mod.version}`,
    translationMethod: 'ترجمة بشرية',
    platformGameId: null,
    cusaId: null,
    ppsaId: null,
    titleId: null,
    mediaId: null,
    supportedFormat: mod.fileFormat,
    systemFirmware: null,
    gameUpdateVersion: null,
    deviceModel: null,
    installType: null,
    cpuArch: null,
    gameVersion: mod.version,
    minAndroidVersion: null,
    extrasLabel: null,
    trailerUrl: null,
    supportUrl: null,
    reactionFire: 4,
    reactionSparkle: 7,
    reactionThumbsUp: mod.endorsements,
    reactionThumbsDown: 0,
    reactions: {
      fire: 4,
      sparkle: 7,
      thumbsup: mod.endorsements,
      thumbsdown: 0,
    },
    authorId: mod.author.id,
    gameId: `trial-game-${mod.game.slug}`,
    categoryId: mod.category?.id ?? null,
    seriesId: null,
    teamId: 'trial-team',
    sectionId: 'trial-section',
    seriesRelation: mod.series ? { id: 'trial-series', name: mod.series, slug: 'series' } : null,
    teamRelation: { id: 'trial-team', name: team, slug: 'team', logoUrl: null },
    sectionRelation: {
      id: 'trial-section',
      name: `${mod.game.platform} ARABIC`,
      slug: mod.game.platform.toLowerCase(),
      key: mod.game.platform,
    },
    game: {
      id: `trial-game-${mod.game.slug}`,
      name: mod.game.name,
      slug: mod.game.slug,
      platform: mod.game.platform,
      releaseYear: null,
      bannerUrl: null,
      logoUrl: null,
      description: null,
      tagline: null,
      category: null,
      featured: false,
      modCount: 1,
      totalDownloads: mod.downloads,
      createdAt: mod.createdAt,
    },
    changelogs: [
      {
        id: `${mod.id}-changelog-1`,
        version: mod.version,
        notes: 'مراجعة لغوية شاملة وتصحيح تنسيق النصوص داخل القوائم.',
        createdAt: mod.updatedAt,
        changedBy: {
          id: mod.author.id,
          username: mod.author.username,
          avatarUrl: mod.author.avatarUrl,
          role: mod.author.role,
        },
      },
      {
        id: `${mod.id}-changelog-0`,
        version: '1.0.0',
        notes: 'الإصدار الأول من التعريب.',
        createdAt: mod.createdAt,
        changedBy: {
          id: mod.author.id,
          username: mod.author.username,
          avatarUrl: mod.author.avatarUrl,
          role: mod.author.role,
        },
      },
    ],
    files: [
      {
        id: `${mod.id}-file-1`,
        modId: mod.id,
        title: `التعريب الكامل — ${mod.name}`,
        description: 'الملف الرئيسي يحتوي كل ملفات التعريب جاهزة للنسخ.',
        alert: null,
        version: mod.version,
        releaseDate: mod.createdAt,
        updatedAt: mod.updatedAt,
        fileSize: mod.fileSize,
        fileFormat: mod.fileFormat,
        order: 0,
        downloadsCount: mod.downloads,
        extrasLabel: null,
        children: [],
        links: [
          {
            id: `${mod.id}-link-1`,
            url: art,
            label: 'الرابط المباشر',
            order: 0,
            downloadsCount: mod.downloads,
          },
          {
            id: `${mod.id}-link-2`,
            url: art,
            label: 'مرآة إضافية',
            order: 1,
            downloadsCount: Math.round(mod.downloads / 3),
          },
        ],
      },
    ],
    teamMembers: [],
    contactLinks: [],
    videoGroups: [],
    customTabs: [],
    siteLinks: [],
  }
}
