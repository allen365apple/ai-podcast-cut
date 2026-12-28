// 最後更新：2026-12-28 20:54（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：測試用的假時間軸檔（照實際匯出的樣子做，內容是編的）
// 測試用的假時間軸檔。樣子照 DaVinci Resolve 實際匯出的做（欄位、順序、淡接旁邊寫 -1 的習慣），
// 檔名、路徑、數字都是編的。

export interface FakeClip {
  file: string;
  start: number;
  end: number;
  in: number;
  out: number;
  level?: number;
  enabled?: boolean;
  /** 片段自己的每秒幾格（預設跟時間軸一樣）。 */
  rate?: number;
}
export interface FakeFade {
  fade: [number, number];
  alignment?: string;
}
export type FakeItem = FakeClip | FakeFade;

const rate = (fps: number, ntsc = false) => `<rate><timebase>${fps}</timebase><ntsc>${ntsc ? "TRUE" : "FALSE"}</ntsc></rate>`;

/** Final Cut Pro 7 XML。files：檔名 → 幾格長。同一個檔第二次出現只寫代號（實際的檔案就是這樣）。 */
export function xmeml(o: { name?: string; fps?: number; ntsc?: boolean; files: Record<string, number>; dir?: string; tracks: FakeItem[][] }): string {
  const fps = o.fps ?? 24;
  const seen = new Set<string>();
  const file = (name: string) => {
    if (seen.has(name)) return `<file id="${name} 1"/>`;
    seen.add(name);
    return `<file id="${name} 1"><duration>${o.files[name]}</duration>${rate(fps, o.ntsc)}<name>${name}</name><pathurl>file://${encodeURI(`${o.dir ?? "/rec/第一集"}/${name}`)}</pathurl><media><audio><channelcount>6</channelcount></audio></media></file>`;
  };
  const item = (x: FakeItem, i: number) =>
    "fade" in x
      ? `<transitionitem><start>${x.fade[0]}</start><end>${x.fade[1]}</end><alignment>${x.alignment ?? "center"}</alignment>${rate(fps, o.ntsc)}<effect><name>Cross Fade (0dB)</name></effect></transitionitem>`
      : `<clipitem id="${x.file} ${i}"><name>${x.file}</name><duration>${o.files[x.file]}</duration>${rate(x.rate ?? fps, o.ntsc)}<start>${x.start}</start><end>${x.end}</end><enabled>${x.enabled === false ? "FALSE" : "TRUE"}</enabled><in>${x.in}</in><out>${x.out}</out>${file(x.file)}<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack><filter><enabled>TRUE</enabled><effect><name>Audio Levels</name><effectid>audiolevels</effectid><parameter><name>Level</name><parameterid>level</parameterid><value>${x.level ?? 1}</value></parameter></effect></filter><filter><effect><name>Audio Pan</name><effectid>audiopan</effectid><parameter><parameterid>pan</parameterid><value>0</value></parameter></effect></filter></clipitem>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="5"><sequence><name>${o.name ?? "第一集 (Resolve)"}</name><duration>1000</duration>${rate(fps, o.ntsc)}<media><video><track><enabled>TRUE</enabled></track></video><audio>${o.tracks.map((t) => `<track>${t.map(item).join("")}<enabled>TRUE</enabled><locked>FALSE</locked></track>`).join("")}</audio></media></sequence></xmeml>`;
}

export interface FakeDrtClip {
  file: string;
  start: number;
  dur: number;
  /** 沒給就是從頭（實際的檔案裡是空的 <In/>）。 */
  in?: number;
  /** 來源多長（秒）；給 null 是有變速的片段（時間對照不是那 9 個位元組）。 */
  sec?: number | null;
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function f64(v: number, littleEndian: boolean): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v, littleEndian);
  return b;
}

/** DaVinci .drt 解開後的幾份 XML。tracks：每條軌的片段；fades：每條軌的淡化，[從第幾格, 幾格長]。 */
export function drt(o: { fps?: number; ver?: string; tracks: FakeDrtClip[][]; fades?: [number, number][][] }): { name: string; text: string }[] {
  const fps = o.fps ?? 24;
  const clip = (c: FakeDrtClip) =>
    `<Element><Sm2TiAudioClip DbId="c"><FieldsBlob>0000</FieldsBlob><Name>${c.file}</Name><Start>${c.start}</Start><Duration>${c.dur}</Duration><Flags>0</Flags>${c.in === undefined ? "<In/>" : `<In>${c.in}</In>`}<MediaRef>ref-${c.file}</MediaRef><MediaStartTime>0</MediaStartTime><MediaFilePath>/rec/第一集/${c.file}</MediaFilePath><MediaFrameRate>${hex(f64(fps, true))}0000000000000000</MediaFrameRate><MediaTimemapBA>${c.sec === null ? "0300112233445566778899aabb" : `02${hex(f64(c.sec ?? 100, false))}`}</MediaTimemapBA><MediaTrackIdx>0</MediaTrackIdx></Sm2TiAudioClip></Element>`;
  const fade = ([start, dur]: [number, number]) => `<Element><Sm2TiTransition DbId="t"><Name>Cross Fade 0dB</Name><Start>${start}</Start><Duration>${dur}</Duration><AlignmentType>2</AlignmentType></Sm2TiTransition></Element>`;
  const track = (t: FakeDrtClip[], i: number) => `<Element><Sm2TiTrack DbId="k${i}"><FieldsBlob>00</FieldsBlob><Sequence>s</Sequence><Items>${t.map(clip).join("")}${(o.fades?.[i] ?? []).map(fade).join("")}</Items><Type>1</Type></Sm2TiTrack></Element>`;
  return [
    { name: "project.xml", text: `<?xml version="1.0" encoding="UTF-8"?>\n<SM_Project DbId="p"><Name>假專案</Name></SM_Project>` },
    {
      name: "SeqContainer/seq.xml",
      text: `<?xml version="1.0" encoding="UTF-8"?>\n<!--DbAppVer="${o.ver ?? "21.2.0.0006"}" DbPrjVer="17"-->\n<Sm2SequenceContainer DbId="s"><FieldsBlob/><VideoTrackVec><Element><Sm2TiTrack DbId="v"><Items/></Sm2TiTrack></Element></VideoTrackVec><AudioTrackVec>${o.tracks.map(track).join("")}</AudioTrackVec><SubtitleTrackVec/></Sm2SequenceContainer>`,
    },
  ];
}
