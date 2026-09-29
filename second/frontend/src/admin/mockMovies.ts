import type { AdminMovie } from './types'

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString()

// API接続前の画面確認用の仮データ（Figmaのダミー内容に合わせている）。
export const mockMovies: AdminMovie[] = [
  {
    id: 'M101', title: '蒼の境界線', titleEn: 'THE BLUE LINE', rating: 'G', durationMin: 115, genre: 'ドラマ',
    director: '山本 一郎', cast: ['佐藤 花子', '鈴木 健太'], synopsis: '', posterUrl: '',
    screeningStartDate: '2026-09-05', status: 'now', updatedAt: hoursAgo(2),
  },
  {
    id: 'M102', title: '夜明けのレクイエム', titleEn: 'REQUIEM AT DAWN', rating: 'PG12', durationMin: 142, genre: 'ドラマ',
    director: '高橋 誠', cast: ['中村 美咲', '田中 翔太', '小林 蒼'],
    synopsis: '夜明け前の港町。失踪した兄の行方を追う音楽家・澪は、兄が遺した未完成の楽譜に隠された手がかりに気づく。旋律を完成させたとき、町に眠る二十年前の真実が明らかになる――。',
    posterUrl: '', screeningStartDate: '2026-08-29', status: 'now', updatedAt: hoursAgo(26),
  },
  {
    id: 'M103', title: '星降る街のシネマ', titleEn: 'CINEMA UNDER THE STARS', rating: 'G', durationMin: 128, genre: 'ドラマ',
    director: '', cast: [], synopsis: '', posterUrl: '',
    screeningStartDate: '2026-09-12', status: 'now', updatedAt: hoursAgo(72),
  },
  {
    id: 'M104', title: 'ハロー、シグナル', titleEn: 'HELLO, SIGNAL', rating: 'G', durationMin: 98, genre: 'SF',
    director: '', cast: [], synopsis: '', posterUrl: '',
    screeningStartDate: '2026-10-17', status: 'coming', updatedAt: hoursAgo(120),
  },
  {
    id: 'M105', title: '銀河鉄道の彼方へ', titleEn: 'BEYOND THE GALAXY RAIL', rating: 'G', durationMin: 121, genre: 'アニメ',
    director: '', cast: [], synopsis: '', posterUrl: '',
    screeningStartDate: '2026-11-01', status: 'coming', updatedAt: hoursAgo(150),
  },
  {
    id: 'M106', title: 'サイレント・シーズン', titleEn: 'SILENT SEASON', rating: 'PG12', durationMin: 109, genre: 'サスペンス',
    director: '', cast: [], synopsis: '', posterUrl: '',
    screeningStartDate: '2026-06-20', status: 'ended', updatedAt: hoursAgo(200),
  },
  {
    id: 'M107', title: '真夜中の観覧車', titleEn: 'MIDNIGHT WHEEL', rating: 'R15+', durationMin: 104, genre: 'スリラー',
    director: '', cast: [], synopsis: '', posterUrl: '',
    screeningStartDate: '2026-05-10', status: 'ended', updatedAt: hoursAgo(400),
  },
]
