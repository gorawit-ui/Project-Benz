/**
 * Icon artwork from the Round-07 design package (design/redesign/), inlined
 * so icons follow currentColor and need no extra requests. Generated from
 * the package's SVG files and source/icon-data.js; edit those and
 * regenerate rather than hand-editing the markup.
 */

/** System icons: inner markup of a 24×24 stroke icon (stroke = currentColor). */
export const SYSTEM_ICONS = {
  "attach": "<path d=\"m8 13.3 5.7-5.8a2 2 0 0 1 2.8 2.8l-7 7a3.5 3.5 0 0 1-5-5l7.4-7.4a5 5 0 0 1 7 7l-7.5 7.5\"/>",
  "calendar": "<rect x=\"3.5\" y=\"5\" width=\"17\" height=\"15.5\" rx=\"2.8\"/><path d=\"M8 3v4m8-4v4M3.5 10h17m-12 4h2m3 0h2m-7 3h2\"/>",
  "camera": "<path d=\"M4.5 6.8h3L9 4.5h6l1.5 2.3h3a2 2 0 0 1 2 2v8.7a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V8.8a2 2 0 0 1 2-2Z\"/><circle cx=\"12\" cy=\"13\" r=\"3.3\"/>",
  "capture": "<path d=\"M5 3l2.3 1.8L9.6 3l2.4 1.8L14.4 3l2.3 1.8L19 3v18l-2.3-1.8-2.3 1.8-2.4-1.8L9.6 21l-2.3-1.8L5 21V3Z\"/><path d=\"M9 12h6m-3-3v6\"/>",
  "check": "<path d=\"m5 12 4 4 10-10\"/>",
  "chevron-down": "<path d=\"m6 9 6 6 6-6\"/>",
  "clock": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M12 7.5v4.8l3.2 1.9\"/>",
  "close": "<path d=\"m6 6 12 12M18 6 6 18\"/>",
  "delete": "<path d=\"M4.5 6.5h15m-2 0-.8 12.2a2 2 0 0 1-2 1.8H9.3a2 2 0 0 1-2-1.8L6.5 6.5m3-2.8h5m-4.4 6.2.2 6.6m3.6-6.6-.2 6.6\"/>",
  "edit": "<path d=\"M5 16v3h3l10-10-3-3-10 10Zm9-9 3 3\"/>",
  "external": "<path d=\"M13.5 4.2h6.3v6.3m-.3-6-8 8M10.5 6H6.2A2.2 2.2 0 0 0 4 8.2v9.6A2.2 2.2 0 0 0 6.2 20h9.6a2.2 2.2 0 0 0 2.2-2.2v-4.3\"/>",
  "filter": "<path d=\"M4.5 5.5h15l-5.7 6.3v6.4l-3.6 1.4v-7.8L4.5 5.5Z\"/>",
  "image": "<rect x=\"3.5\" y=\"4.5\" width=\"17\" height=\"15\" rx=\"2.5\"/><circle cx=\"9\" cy=\"9\" r=\"1.4\"/><path d=\"m4 16.5 4.2-3.7 3 2.5 3.5-4 5.4 5\"/>",
  "logout": "<path d=\"M11 4.5H6.8A2.3 2.3 0 0 0 4.5 6.8v10.4a2.3 2.3 0 0 0 2.3 2.3H11M9.5 12h10m-3.5-3.5 3.5 3.5-3.5 3.5\"/>",
  "overview": "<path d=\"M4 4.5v15h16M8.5 15.5v-4m4 4v-7m4 7v-9\"/>",
  "pdf": "<path d=\"M6.5 3.5h7.3l3.7 3.8v13.2h-11zM13.8 3.5v3.8h3.7M12 10v6m-2.3-2.1L12 16l2.3-2.1\"/>",
  "receipt-doc": "<path d=\"M6 3.5h8l4 4v13H6zM14 3.5v4h4M9 12h6m-6 4h6\"/>",
  "refresh": "<path d=\"M19.5 10a7.7 7.7 0 1 0 .2 4.2m.3-10v5.9h-5.9\"/>",
  "review": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"m8.5 12 2.4 2.5 4.7-5\"/>",
  "search": "<circle cx=\"10.5\" cy=\"10.5\" r=\"5.5\"/><path d=\"m15 15 4.5 4.5\"/>",
  "warning": "<path d=\"M10.3 4.8a2 2 0 0 1 3.4 0l7.2 12.3a2 2 0 0 1-1.7 3H4.8a2 2 0 0 1-1.7-3L10.3 4.8ZM12 9v4m0 3h.01\"/>"
} as const;

export type SystemIconName = keyof typeof SYSTEM_ICONS;

/** Document-type icons keyed by the app's DocumentType value. */
export const DOC_TYPE_ICONS: Record<string, string> = {
  "ใบเสร็จรับเงิน": "<path d=\"M6 4l2 1.5L10 4l2 1.5L14 4l2 1.5L18 4v16l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 20V4Zm3 5h6m-6 3h6m-6 3h4\"/>",
  "ใบกำกับภาษี": "<path d=\"M6 3h8l4 4v14H6V3Zm8 0v5h4m-8 8 4-5\"/><circle cx=\"10\" cy=\"11\" r=\".9\"/><circle cx=\"14\" cy=\"16\" r=\".9\"/>",
  "บิลเงินสด": "<path d=\"M3 7h18v10H3zm0 3a3 3 0 0 0 3-3m12 0a3 3 0 0 0 3 3m-18 4a3 3 0 0 1 3 3m12 0a3 3 0 0 1 3-3\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/>",
  "บิลทางด่วน": "<path d=\"M5 20v-7h3v7m-5 0h7m-2-6 12-5-1-3-11 5m4-2 1 3m3-4 1 3\"/>",
  "สลิป Grab": "<rect x=\"6\" y=\"3\" width=\"12\" height=\"18\" rx=\"2\"/><path d=\"M11 18h2m-1-3s3-2.7 3-4.6a3 3 0 0 0-6 0c0 1.9 3 4.6 3 4.6Zm0-4.5h.1\"/>"
};

/** Category group artwork (24×24 stroke icon) and its badge colour. */
export const CATEGORY_GROUPS = {
  "food": {
    "title": "อาหารและเครื่องดื่ม",
    "color": "#F8E9D0",
    "icon": "<circle cx=\"11\" cy=\"12\" r=\"4\"/><path d=\"M3 4v5c0 2 3 2 3 0V4M4.5 10.5V20M20 4c-2.2 2-2.8 4.7-2.8 7H20m0-7v16\"/>"
  },
  "travel": {
    "title": "เดินทาง",
    "color": "#DDEEF8",
    "icon": "<path d=\"m4 11 2-5h12l2 5M4 17v2h2v-2m12 0v2h2v-2M3 12v5h18v-5l-1-1H4l-1 1Z\"/><path d=\"M6 14h2m8 0h2\"/>"
  },
  "delivery": {
    "title": "จัดส่งเอกสาร/ไปรษณีย์",
    "color": "#F5E2D9",
    "icon": "<path d=\"m12 3 8.5 4.5v9L12 21l-8.5-4.5v-9L12 3Zm0 9 8.5-4.5M12 12l-8.5-4.5M12 12v9M8 5l8.5 4.6\"/>"
  },
  "stationery": {
    "title": "เครื่องเขียนและวัสดุสำนักงาน",
    "color": "#E8E5FB",
    "icon": "<path d=\"M11 20H5V4h10v4M8 8h4M8 11h3m2 6 5.4-5.4 2.2 2.2L15 19l-3 1 .8-3Z\"/>"
  },
  "cleaning": {
    "title": "ทำความสะอาดและแม่บ้าน",
    "color": "#DBF1EA",
    "icon": "<path d=\"M10 4h8l2 3h-7l-2 2m2-5V2m-2 7-1 3-4 2v6h10v-7l-3-4Zm-1 6h4\"/>"
  },
  "repair": {
    "title": "ซ่อมแซม ติดตั้ง และเครื่องมือ",
    "color": "#F8ECD5",
    "icon": "<path d=\"M14 5a4.6 4.6 0 0 0-5.9 6L4 15a2.5 2.5 0 0 0 3.5 3.5l4.2-4.2a4.6 4.6 0 0 0 5.9-5.9l-3.1 2L12 8.1l2-3.1Z\"/>"
  },
  "utilities": {
    "title": "ไฟฟ้า น้ำประปา โทรศัพท์ อินเทอร์เน็ต",
    "color": "#E3EAFB",
    "icon": "<path d=\"M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0V8Zm6 9v4\"/>"
  },
  "fees": {
    "title": "ค่าธรรมเนียม ภาษี และเอกสารราชการ",
    "color": "#F8E4EA",
    "icon": "<path d=\"M14 20H5V4h9l4 4v4M14 4v5h4M8 10h3m-3 4h3\"/><circle cx=\"16.5\" cy=\"16.5\" r=\"3\"/><path d=\"m15 19-1 2m4-2 1 2\"/>"
  },
  "insurance": {
    "title": "ประกันและเงินมัดจำ",
    "color": "#DCECE4",
    "icon": "<path d=\"m12 3 7 3v5c0 4.1-2.3 7.1-7 10-4.7-2.9-7-5.9-7-10V6l7-3Z\"/><path d=\"m9 12 2 2 4-4\"/>"
  },
  "hospitality": {
    "title": "รับรองและของขวัญ",
    "color": "#FBE3D8",
    "icon": "<path d=\"M4 10h16v4H4zm2 4v6h12v-6m-6-4v10m0-10c-3.3 0-5.4-1.1-5.4-3 0-2.4 4.2-2.4 5.4 3Zm0 0c3.3 0 5.4-1.1 5.4-3 0-2.4-4.2-2.4-5.4 3Z\"/>"
  },
  "welfare": {
    "title": "สวัสดิการและกิจกรรมพนักงาน",
    "color": "#F7E3F1",
    "icon": "<path d=\"M12 20 5.1 13.4c-5-4.5.9-10.5 4.8-6.9l2.1 2.1 2.1-2.1c3.9-3.6 9.8 2.4 4.8 6.9L12 20Z\"/>"
  },
  "training": {
    "title": "สัมมนา ฝึกอบรม หนังสือ",
    "color": "#E2EBD4",
    "icon": "<path d=\"M12 20V7C9 4.5 6 4.8 3 5.5v13C6 17.8 9 17.5 12 20Zm0 0V7c3-2.5 6-2.2 9-1.5v13c-3-.7-6-1-9 1.5Z\"/>"
  },
  "general": {
    "title": "บริการทั่วไปและอื่นๆ",
    "color": "#E5E9EC",
    "icon": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M8 12h.1m3.9 0h.1m3.9 0h.1\" stroke-width=\"2.4\"/>"
  }
} as const;

export type CategoryGroup = keyof typeof CATEGORY_GROUPS;

const GROUP_BY_CODE: Record<string, CategoryGroup> = {
  "EXP00000000026": "food",
  "EXP00000000030": "food",
  "EXP00000000025": "travel",
  "EXP00000000031": "delivery",
  "SER00000000018": "delivery",
  "EXP00000000032": "stationery",
  "EXP00000000033": "stationery",
  "EXP00000000034": "stationery",
  "SER00000000020": "stationery",
  "EXP00000000035": "cleaning",
  "EXP00000000036": "cleaning",
  "EXP00000000039": "cleaning",
  "EXP00000000045": "cleaning",
  "SER00000000025": "cleaning",
  "EXP00000000004": "repair",
  "EXP00000000037": "repair",
  "EXP00000000038": "repair",
  "EXP00000000040": "repair",
  "SER00000000002": "repair",
  "SER00000000022": "repair",
  "SER00000000027": "utilities",
  "SER00000000028": "utilities",
  "SER00000000029": "utilities",
  "EXP00000000041": "utilities",
  "EXP00000000007": "fees",
  "SER00000000003": "fees",
  "EXP00000000042": "fees",
  "EXP00000000043": "fees",
  "EXP00000000044": "fees",
  "SER00000000032": "fees",
  "SER00000000030": "insurance",
  "EXP00000000053": "insurance",
  "EXP00000000046": "hospitality",
  "EXP00000000047": "hospitality",
  "SER00000000033": "hospitality",
  "EXP00000000029": "welfare",
  "EXP00000000058": "welfare",
  "SER00000000019": "training",
  "SER00000000023": "general",
  "EXP00000000023": "general",
  "EXP00000000048": "general"
};

const GROUP_BY_NAME: Record<string, CategoryGroup> = {
  "สำนักงาน-วัสดุสิ้นเปลือง": "stationery",
  "สวัสดิการ": "welfare"
};

/**
 * Group for a category option such as "[EXP00000000030] ค่าอาหาร" or the
 * code-less "สวัสดิการ". The code decides first (two categories share a
 * label under different codes); unknown values fall back to "general".
 */
export function categoryGroupFor(category: string | null | undefined): CategoryGroup {
  const value = (category ?? "").trim();
  const code = /^\[([A-Z]{3}\d+)\]/.exec(value)?.[1];
  if (code && GROUP_BY_CODE[code]) return GROUP_BY_CODE[code];
  const name = value.replace(/^\[[^\]]*\]\s*/, "");
  return GROUP_BY_NAME[name] ?? GROUP_BY_NAME[value] ?? "general";
}
