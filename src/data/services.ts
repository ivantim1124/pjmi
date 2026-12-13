import { siteConfig } from './site';

export type IconName =
  | 'science' | 'poll' | 'lab' | 'pen' | 'trophy' | 'book' | 'chart' | 'seats' | 'toolbox' | 'link';

export const iconPaths: Record<IconName, string> = {
  science: 'M3 18h4l4-12h10M13 11l6 8m0-8-6 8',
  poll: 'M4 20h16M6 16V9m6 7V4m6 12v-5',
  lab: 'M9 3h6M10 3v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8',
  pen: 'm4 20 4.5-1.1L20 7.4a2 2 0 0 0 0-2.8l-.6-.6a2 2 0 0 0-2.8 0L5.1 15.5 4 20Zm10.7-14.1 3.4 3.4',
  trophy: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3',
  book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19a2 2 0 0 1 2-2h13',
  chart: 'M3 3v18h18M8 17v-5M13 17V8M18 17v-3',
  seats: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  toolbox: 'M3 8h18v12H3zM9 8V5h6v3M3 13h18',
  link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
};

export type Service = {
  id: string;
  title: string;
  desc: string;
  href: string;
  host: string;
  icon: IconName;
  keywords: string;
};

export type ServiceGroup = {
  id: string;
  title: string;
  note: string;
  items: Service[];
};

const svc = (s: Service): Service => s;

export const services = {
  competitions: svc({ id: 'competitions', title: '比賽專區', desc: '近期科技競賽、科展與活動時程，支援狀態篩選。', href: siteConfig.competitionBoardUrl, host: 'competitions.pjmi.dpdns.org', icon: 'trophy', keywords: '比賽 競賽 科展 活動 時程 截止' }),
  vocabulary: svc({ id: 'vocabulary', title: '單字練習', desc: '依段考、課本與雜誌範圍出題，支援拼字、選擇與發音預習。', href: siteConfig.vocabularyPracticeUrl, host: 'englishword.pjmi.dpdns.org', icon: 'book', keywords: '英文 單字 背誦 段考 拼字 發音 vocabulary' }),
  school: svc({ id: 'school', title: '成績計算室', desc: '段考學分加權平均試算，與第三次段考及格目標分數推算。', href: siteConfig.schoolUrl, host: 'school.pjmi.dpdns.org', icon: 'chart', keywords: '成績 學分 加權 平均 及格 段考 計算' }),
  seating: svc({ id: 'seating', title: '座位安排', desc: '班級名單匯入、隨機排位、指定空位與 A4 座位表及名條列印。', href: siteConfig.seatingPlannerUrl, host: 'seating.pjmi.dpdns.org', icon: 'seats', keywords: '座位 排位 名單 名條 班級 列印 seating' }),
  tools: svc({ id: 'tools', title: '小工具箱', desc: '18 項本機工具：PDF 壓縮、計時、字數、存證信函、收據、QR Code、JSON、雜湊、正則等。', href: siteConfig.toolsUrl, host: 'tools.pjmi.dpdns.org', icon: 'toolbox', keywords: '工具 pdf 計時 蕃茄鐘 字數 qr json base64 雜湊 正則 簡繁 時間戳 顏色 密碼 收據 存證信函' }),
  files: svc({ id: 'files', title: '連結與訊息', desc: '常用連結、影片與文字備忘整理空間。', href: siteConfig.fileVaultUrl, host: 'file.pjmi.dpdns.org', icon: 'link', keywords: '連結 影片 備忘 文字 收藏 file' }),
  whiteboard: svc({ id: 'whiteboard', title: '共享白板', desc: '在同一張無限畫布上即時繪圖，可查看目前在線人數。', href: siteConfig.whiteboardUrl, host: 'whiteboard.pjmi.dpdns.org', icon: 'pen', keywords: '白板 繪圖 畫布 協作 即時 whiteboard' }),
  science: svc({ id: 'science', title: '數理公式', desc: '搜尋 60 個公式、反求未知數，探索函數圖形與單擺運動。', href: siteConfig.workspaceUrl + '/science', host: 'workspace.pjmi.dpdns.org/science', icon: 'science', keywords: '數學 物理 公式 函數 圖形 單擺 理化' }),
  poll: svc({ id: 'poll', title: '即時投票與問卷', desc: '用房號或 QR Code 加入投票，投影即時統計並匯出 Excel。', href: siteConfig.workspaceUrl + '/poll', host: 'workspace.pjmi.dpdns.org/poll', icon: 'poll', keywords: '投票 問卷 房號 qr 統計 excel poll' }),
  lab: svc({ id: 'lab', title: '數位實驗記錄簿', desc: '管理研究專案、保存實驗版本與附件，比較模型指標。', href: siteConfig.workspaceUrl + '/lab', host: 'workspace.pjmi.dpdns.org/lab', icon: 'lab', keywords: '實驗 記錄 研究 專案 版本 附件 模型 指標 lab' }),
};

/** 首屏快速入口：最常用的四個站台。 */
export const quickAccess: Service[] = [services.competitions, services.vocabulary, services.school, services.seating];

/** 依用途分組；每個站台只出現在一組。 */
export const serviceGroups: ServiceGroup[] = [
  { id: 'study', title: '學習', note: '背單字、算成績、查公式', items: [services.vocabulary, services.school, services.science] },
  { id: 'class', title: '班級', note: '排座位、收意見', items: [services.seating, services.poll] },
  { id: 'tools', title: '工具', note: '處理文件、整理連結、一起畫', items: [services.tools, services.files, services.whiteboard] },
  { id: 'contest', title: '賽事與研究', note: '追蹤比賽、記錄實驗', items: [services.competitions, services.lab] },
];
