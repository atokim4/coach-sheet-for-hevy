/** The nasty files. H = header with result columns. */
import { strToU8, zipSync } from 'fflate';
import { cell, pack, parts, sheetXml, wb, type C } from './kit.ts';
const H = ['Exercise', 'Sets', 'Reps', 'Load (kg)', 'Actual load', 'Actual reps'];
const HL = ['Exercise', 'Sets', 'Reps', 'Load', 'Actual load', 'Actual reps'];
const base = (): C[][] => [H, ['Squat', 3, 5, 100], ['Deadlift', 3, 5, 120], ['Bench Press (Barbell)', 3, '8-10', 70]];
const u16 = (s: string, be = false) => { const o = new Uint8Array(2 + s.length * 2); o[be ? 0 : 1] = 0xfe; o[be ? 1 : 0] = 0xff; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); o[2 + i * 2 + (be ? 1 : 0)] = c & 255; o[2 + i * 2 + (be ? 0 : 1)] = c >> 8; } return o; };
const csv = (s: string) => new TextEncoder().encode(s);
const patch = (p: Record<string, Uint8Array>, n: string, f: (s: string) => string) => ({ ...p, [n]: strToU8(f(new TextDecoder().decode(p[n]!))) });
const S1 = 'xl/worksheets/sheet1.xml';
const array = (v: boolean): C[][] => [H, ['Squat', 3, 5, { f: 'G2:G4*2', fa: 't="array" ref="D2:D4"', ...(v ? { v: 100 } : {}) }, null, null, 50], ['Deadlift', 3, 5, v ? 120 : { raw: '<c r="@@"/>' }, null, null, 60], ['Bench Press (Barbell)', 3, 5, v ? 70 : { raw: '<c r="@@"/>' }, null, null, 35]];
export const inputs: Record<string, () => Uint8Array> = {
  '01-hidden-row.xlsx': () => wb([{ rows: [...base(), ['Overhead Press (Barbell)', 5, 5, 200]], rowAttrs: { 5: 'hidden="1"' } }]),
  '02-hidden-col.xlsx': () => wb([{ rows: [['Exercise', 'Sets', 'Reps', 'Weight (kg)', 'Load (kg)', 'Actual load', 'Actual reps'], ['Squat', 3, 5, 999, 100], ['Deadlift', 3, 5, 888, 120]], cols: '<col min="4" max="4" width="9" hidden="1" customWidth="1"/>' }]),
  '03-hidden-sheet.xlsx': () => wb([{ name: 'Plan', rows: base() }, { name: 'Old', state: 'hidden', rows: [H, ['Squat', 3, 5, 60]] }, { name: 'Very', state: 'veryHidden', rows: [H, ['Squat', 3, 5, 61]] }]),
  '04-merged-results.xlsx': () => wb([{ rows: [H, ['Squat', 3, 5, 100, { s: 5 }, { s: 5 }], ['Deadlift', 3, 5, 120, { s: 5 }, { s: 5 }], ['Bench Press (Barbell)', 3, 5, 70, { s: 5 }, { s: 5 }]], after: '<mergeCells count="2"><mergeCell ref="E2:F2"/><mergeCell ref="E3:E4"/></mergeCells>' }]),
  '05-protected.xlsx': () => wb([{ rows: base().map((r, i) => (i ? [...r, { s: 5 }, { s: 5 }] : r)), after: '<sheetProtection password="CC1A" sheet="1" objects="1" scenarios="1"/>' }]),
  '06-shared-rich.xlsx': () => wb([{ rows: [H, [{ raw: '<c r="@@" t="s"><v>0</v></c>' }, 3, { raw: '<c r="@@" t="s"><v>1</v></c>' }, 100], [{ raw: '<c r="@@" t="s"><v>2</v></c>' }, 3, 5, 120]] }], { sst: '<si><r><rPr><b/></rPr><t>Squ</t></r><r><t>at</t></r><rPh sb="0" eb="1"><t>XX</t></rPh></si><si><r><t xml:space="preserve">8</t></r><r><t>-10</t></r></si><si><t>Deadlift</t></si>' }),
  '07-formula-results.xlsx': () => wb([{ rows: [H, ['Squat', 3, 5, 100, { f: 'D2', v: 100 }, { f: 'C2' }], ['Deadlift', 3, 5, 120, null, null]] }]),
  '08-shared-formula.xlsx': () => wb([{ rows: [H, ['Squat', 3, 5, { f: 'G2*2', fa: 't="shared" ref="D2:D4" si="0"', v: 100 }, null, null, 50], ['Deadlift', 3, 5, { f: '', fa: 't="shared" si="0"', v: 120 }, null, null, 60], ['Bench Press (Barbell)', 3, 5, { f: '', fa: 't="shared" si="0"', v: 70 }, null, null, 35]] }]),
  '09-array-cached.xlsx': () => wb([{ rows: array(true) }]),
  '10-array-uncached.xlsx': () => wb([{ rows: array(false) }]),
  '11-load-uncached.xlsx': () => wb([{ rows: [H, ['Squat', 3, 5, { f: 'G2*2' }, null, null, 50], ['Deadlift', 3, 5, 120]] }]),
  '12-name-uncached.xlsx': () => wb([{ rows: [H, ['Squat', 3, 5, 100], [{ f: 'Names!A1' }, 4, 12, 20], ['Deadlift', 3, 5, 120]] }, { name: 'Names', rows: [['Lateral Raise (Dumbbell)']] }]),
  '13-reps-uncached.xlsx': () => wb([{ rows: [H, ['Squat', { f: '1+2' }, { f: '2+3' }, 100], ['Deadlift', 3, 5, 120]] }]),
  '14-two-tables.xlsx': () => wb([{ rows: [['Day 1'], ...base(), [], ['Day 2'], H, ['Overhead Press (Barbell)', 3, 5, 40], ['Squat', 2, 8, 80]] }]),
  '15-side-by-side.xlsx': () => wb([{ rows: [['Day 1', null, null, null, null, null, null, 'Day 2'], [...H, null, ...H], ['Squat', 3, 5, 100, null, null, null, 'Deadlift', 3, 5, 120], ['Bench Press (Barbell)', 3, 5, 70, null, null, null, 'Overhead Press (Barbell)', 3, 8, 40]] }]),
  '16-reps-dates.xlsx': () => wb([{ rows: [H, ['Squat', 3, { v: 45573, s: 1 }, 100], ['Deadlift', 3, '8-Oct', 120], ['Bench Press (Barbell)', 3, '10/8/2024', 70]] }]),
  '17-reps-dates-1904.xlsx': () => wb([{ rows: [H, ['Squat', 3, { v: 44111, s: 1 }, 100], ['Deadlift', 3, 5, 120]] }], { wbPr: '<workbookPr date1904="1"/>' }),
  '18-iso-date.xlsx': () => wb([{ rows: [H, ['Squat', 3, { raw: '<c r="@@" s="1" t="d"><v>2024-10-08</v></c>' }, 100, { raw: '<c r="@@" s="1" t="d"><v>2024-10-08</v></c>' }], ['Deadlift', 3, 5, 120]] }]),
  '19-reps-shortdate.csv': () => csv('Exercise,Sets,Reps,Load (kg),Actual load,Actual reps\r\nSquat,3,8/10/24,100,,\r\nDeadlift,3,10-08-24,120,,\r\n'),
  '20-mixed-one-marked.xlsx': () => wb([{ rows: [HL, ['Squat', 3, 5, 100], ['Deadlift', 3, 5, 120], ['Lateral Raise (Dumbbell)', 3, 12, '20 lb']] }]),
  '21-mixed-two-tables.xlsx': () => wb([{ rows: [['Day 1'], H, ['Squat', 3, 5, 100], ['Deadlift', 3, 5, 120], [], ['Day 2'], ['Exercise', 'Sets', 'Reps', 'Load (lb)', 'Actual load (lb)', 'Actual reps'], ['Bench Press (Barbell)', 3, 5, 135], ['Overhead Press (Barbell)', 3, 5, 95]] }]),
  '22-plan-kg-actual-lb.xlsx': () => wb([{ rows: [['Exercise', 'Sets', 'Reps', 'Load (kg)', 'Actual (lb)', 'Actual reps'], ['Squat', 3, 5, 100], ['Deadlift', 3, 5, 120]] }]),
  '23-mixed-formats.xlsx': () => wb([{ rows: [HL, ['Squat', 3, 5, { v: 100, s: 2 }], ['Deadlift', 3, 5, { v: 225, s: 3 }]] }]),
  '24-partly-done.xlsx': () => wb([{ rows: [['Exercise', 'Sets', 'Reps', 'Load (kg)', 'Set 1', 'Set 2', 'Set 3'], ['Squat', 3, 5, 100, '100x5'], ['Deadlift', 3, 5, 120, null, '115x5'], ['Bench Press (Barbell)', 3, 5, 70]] }]),
  '25-date-styled-result.xlsx': () => wb([{ rows: [H, ['Squat', 3, 5, 100, { s: 4 }, { s: 1 }], ['Deadlift', 3, 5, 120]] }]),
  '26-stray-xfd.xlsx': () => wb([{ rows: [['Exercise', 'Sets', 'Reps', 'Load (kg)'], ['Squat', 3, 5, 100], ['Deadlift', 3, 5, 120]], data: undefined, dim: 'A1:XFD1048576', after: '' }].map((s) => ({ ...s, xml: sheetXml(s).replace('</row>', '<c r="XFD1"><v>1</v></c></row>') }))),
  '27-title-merged-xfd.xlsx': () => wb([{ rows: [['My program'], ['Exercise', 'Sets', 'Reps', 'Load (kg)'], ['Squat', 3, 5, 100], ['Deadlift', 3, 5, 120]], after: '<mergeCells count="1"><mergeCell ref="A1:XFD1"/></mergeCells>' }]),
  '28-stray-last-row.xlsx': () => { const s = { rows: base(), dim: 'A1:XFD1048576' }; return wb([{ xml: sheetXml(s).replace('</sheetData>', '<row r="1048576"><c r="A1048576"><v>1</v></c></row></sheetData>') }]); },
  '29-prefixed.xlsx': () => { const p = parts([{ rows: base().map((r, i) => (i ? [...r, { s: 5 }] : r)) }]); return pack(patch(p, S1, (s) => s.replace(/<(\/?)([a-zA-Z])/g, '<$1x:$2').replace('xmlns=', 'xmlns:x='))); },
  '30-no-r.xlsx': () => { const p = parts([{ rows: base().map((r, i) => (i ? [...r, { s: 5 }, { s: 5 }] : r)) }]); return pack(patch(p, S1, (s) => s.replace(/ r="[A-Z]*\d+"/g, ''))); },
  '31-row-no-r-gap.xlsx': () => { const p = parts([{ rows: [['My program'], [], ...base()] }]); return pack(patch(p, S1, (s) => s.replace(/<row r="\d+"/g, '<row'))); },
  '32-entities.xlsx': () => { const p = parts([{ rows: base() }]); return pack(patch(p, S1, (s) => s.replace('?>', '?><!DOCTYPE worksheet [<!ENTITY kg "100"><!ENTITY x SYSTEM "file:///etc/passwd">]>').replace('<v>100</v>', '<v>&kg;</v>').replace('Deadlift', 'Deadlift&x;'))); },
  '33-bad-charref.xlsx': () => { const p = parts([{ rows: base() }]); return pack(patch(p, S1, (s) => s.replace('Deadlift', 'Deadlift&#x1100000;'))); },
  '34-comment-cdata.xlsx': () => { const p = parts([{ rows: base() }]); return pack(patch(p, S1, (s) => s.replace('<row r="3">', '<!-- <row r="9"><c r="A9"><v>1</v></c></row> --><row r="3">').replace('<t xml:space="preserve">Deadlift</t>', '<t><![CDATA[Deadlift]]></t>').replace('<v>120</v>', '<!-- was <v>90</v> --><v>120</v>'))); },
  '35-truncated-xml.xlsx': () => { const p = parts([{ rows: base() }]); return pack(patch(p, S1, (s) => s.slice(0, s.indexOf('<row r="4"') + 30))); },
  '36-truncated-zip.xlsx': () => { const b = inputs['14-two-tables.xlsx']!(); return b.slice(0, b.length * 0.7 | 0); },
  '37-flipped-byte.xlsx': () => { const b = pack(parts([{ rows: base() }]), 0), t = Buffer.from(b), i = t.indexOf('<v>100</v>'); t[i + 3] = 0x33; return new Uint8Array(t); },
  '38-zip-bomb.xlsx': () => { const p = parts([{ rows: base() }]); return pack({ ...p, 'xl/media/bomb.bin': new Uint8Array(400e6) }); },
  '39-zip-bomb-lying.xlsx': () => { const b = Buffer.from(inputs['38-zip-bomb.xlsx']!()); let i = b.lastIndexOf('xl/media/bomb.bin'); b.writeUInt32LE(1000, i - 46 + 24); return new Uint8Array(b); },
  '40-orphan-close.xlsx': () => { const p = parts([{ rows: base() }]); return pack(patch(p, S1, (s) => s.replace('<sheetData>', '<sheetData></row>'))); },
  '41-inject.csv': () => csv('Exercise,Sets,Reps,Load (kg),Actual load,Actual reps,Notes\r\n=cmd|\'/c calc\'!A1,3,5,100,,,"=HYPERLINK(""http://x"",""a"")"\r\n"Squat <b> & ""low"" =1+1",3,5,100,,,@SUM(1)\r\nDeadlift,3,5,120,,,+1\r\n'),
  '42-semicolon-decimal.csv': () => csv('\uFEFFExercise;Sets;Reps;Load (kg);Actual load;Actual reps\r\nSquat;3;5;102,5;;\r\nDeadlift;3;8-10;120,25;;\r\n'),
  '43-utf16le.csv': () => u16('Exercise\tSets\tReps\tLoad (kg)\tActual load\tActual reps\r\nSquat\t3\t5\t100\t\t\r\nDeadlift – añ\t3\t5\t120\t\t\r\n'),
  '44-utf16be.csv': () => u16('Exercise,Sets,Reps,Load (kg)\r\nSquat,3,5,100\r\n', true),
  '45-linebreaks.csv': () => csv('Exercise,Sets,Reps,Load (kg),Notes,Actual load,Actual reps\n"Squat\n(Barbell)",3,5,100,"slow, then\r\n""fast""",,\nDeadlift,3,5,120,,,\n'),
  '46-names.xlsx': () => wb([{ name: "A&B <1> 'q'", rows: [H, ['Squat <heavy> & =fast', 3, 5, 100], ['=Deadlift', 3, 5, 120], ["Farmer's & Co", 3, 5, 70]] }]),
  '47-thousands.csv': () => csv('Exercise,Sets,Reps,Load (lb),Actual load,Actual reps\nLeg Press (Machine),3,5,"1,025",,\nSquat,3,5,315,,\n'),
  '48-bom-part.xlsx': () => { const p = parts([{ rows: base() }]); return pack({ ...p, [S1]: Uint8Array.from([0xef, 0xbb, 0xbf, ...p[S1]!]) }); },
  '49-latin1-part.xlsx': () => { const p = parts([{ rows: [...base(), ['Développé couché', 3, 5, 50]] }]); const s = new TextDecoder().decode(p[S1]!).replace('UTF-8', 'ISO-8859-1'); return pack({ ...p, [S1]: Uint8Array.from(s, (c) => c.charCodeAt(0)) }); },
  '50-empty-shared.xlsx': () => wb([{ rows: [H, [{ raw: '<c r="@@" t="s"><v>0</v></c>' }, 3, 5, { raw: '<c r="@@" t="s"><v></v></c>' }], ['Deadlift', 3, 5, 120]] }], { sst: '<si><t>Squat</t></si>' }),
  '51-array-results.xlsx': () => wb([{ rows: [H, ['Squat', 3, 5, 100, { f: 'D2:D3', fa: 't="array" ref="E2:E3"' }], ['Deadlift', 3, 5, 120, { raw: '<c r="@@"/>' }]] }]),
  '52-ods.xlsx': () => zipSync({ mimetype: strToU8('application/vnd.oasis.opendocument.spreadsheet'), 'content.xml': strToU8('<x/>') }),
  '53-sep-line.csv': () => csv('sep=;\r\nExercise;Sets;Reps;Load (kg);Actual load;Actual reps\r\nSquat;3;5;100;;\r\nDeadlift;3;5;120;;\r\n'),
  '54-reps-dates-styled-scheme.xlsx': () => wb([{ rows: [['Exercise', 'Sets x Reps', 'Load (kg)', 'RPE', 'Actual'], ['Squat', { v: 45416, s: 1 }, 100, { v: 45543, s: 1 }], ['Deadlift', '3x5', 120, 8]] }]),
};
export { cell };
