// 内置曲库：公版旋律 + 原创练习曲（全部用 alphaTex 描述，交给 alphaTab 渲染/播放）
import { buildScoreTex } from './atex.js';

const Q = (...n) => ({ d: 4, n });
const H = (...n) => ({ d: 2, n });
const W = (...n) => ({ d: 1, n });
const E8 = (...n) => ({ d: 8, n });
const R = (d = 4) => ({ d, r: true });
const HB = (props, ...n) => ({ d: 2, n, props }); // 带技巧记号的两拍音
const NOTE = (d, props, ...n) => ({ d, n, props }); // 内部弦号：0=低音 E … 5=高音 e

const RAW = [
  /* ---------------- 公版旋律 ---------------- */
  {
    id: 'twinkle', title: '小星星', artist: '公版旋律', level: '初级', minutes: 2, bpm: 90,
    tags: ['公版', '单音', '1-2 弦'],
    desc: '全程只在 2 弦和 1 弦上弹，最适合刚拿起拨片的人：看谱、跟光标，把每个音弹干净。',
    build() {
      const C = [1, 4], D = [3, 4], Ed = [0, 5], F = [1, 5], G = [3, 5], A = [5, 5];
      return [
        [Q(C), Q(C), Q(G), Q(G)],
        [Q(A), Q(A), H(G)],
        [Q(F), Q(F), Q(Ed), Q(Ed)],
        [Q(D), Q(D), H(C)],
        [Q(G), Q(G), Q(F), Q(F)],
        [Q(Ed), Q(Ed), H(D)],
        [Q(G), Q(G), Q(F), Q(F)],
        [Q(Ed), Q(Ed), H(D)],
        [Q(C), Q(C), Q(G), Q(G)],
        [Q(A), Q(A), H(G)],
        [Q(F), Q(F), Q(Ed), Q(Ed)],
        [Q(D), Q(D), H(C)],
      ];
    },
  },
  {
    id: 'ode-to-joy', title: '欢乐颂', artist: '贝多芬（公版）', level: '初级', minutes: 2, bpm: 96,
    tags: ['公版', '单音', '旋律'],
    desc: '贝多芬第九交响曲的主题，C 大调单音旋律，音符都在前 3 品附近。',
    build() {
      const E = [0, 5], F = [1, 5], G = [3, 5], D = [3, 4], C = [1, 4];
      return [
        [Q(E), Q(E), Q(F), Q(G)],
        [Q(G), Q(F), Q(E), Q(D)],
        [Q(C), Q(C), Q(D), Q(E)],
        [H(E), Q(D), Q(D)],
        [Q(E), Q(E), Q(F), Q(G)],
        [Q(G), Q(F), Q(E), Q(D)],
        [Q(C), Q(C), Q(D), Q(E)],
        [H(D), H(C)],
      ];
    },
  },
  {
    id: 'two-tigers', title: '两只老虎', artist: '法国民谣（公版）', level: '初级', minutes: 2, bpm: 100,
    tags: ['公版', '单音', '八分音符'],
    desc: '带一点八分音符（一拍两下）的入门曲，顺便练“一个音紧接一个音”的连贯。',
    build() {
      const C = [1, 4], D = [3, 4], Ed = [0, 5], F = [1, 5], G = [3, 5], A = [5, 5], G3 = [0, 3];
      return [
        [Q(C), Q(D), Q(Ed), Q(C)],
        [Q(C), Q(D), Q(Ed), Q(C)],
        [Q(Ed), Q(F), H(G)],
        [Q(Ed), Q(F), H(G)],
        [E8(G), E8(A), E8(G), E8(F), Q(Ed), Q(C)],
        [E8(G), E8(A), E8(G), E8(F), Q(Ed), Q(C)],
        [Q(C), Q(G3), H(C)],
        [Q(C), Q(G3), H(C)],
      ];
    },
  },
  {
    id: 'happy-birthday', title: '生日快乐', artist: '公版旋律', level: '初级', minutes: 2, bpm: 92,
    tags: ['公版', '高把位', '1 弦为主'],
    desc: '主要在高音 e 弦 3~13 品上弹；第一次上高把位时用它来找手型。',
    build() {
      const G = [3, 5], A = [5, 5], B = [7, 5], C5 = [8, 5], D5 = [10, 5], E5 = [12, 5], F5 = [13, 5];
      return [
        [Q(G), Q(G), Q(A), Q(G)],
        [H(C5), H(B)],
        [Q(G), Q(G), Q(A), Q(G)],
        [H(D5), H(C5)],
        [E8(G), E8(G), Q(E5), Q(C5), Q(B)],
        [Q(A), E8(F5), E8(F5), Q(E5), Q(C5)],
        [H(D5), H(C5)],
      ];
    },
  },
  {
    id: 'new-year', title: '新年好', artist: '公版旋律', level: '初级', minutes: 2, bpm: 100,
    tags: ['公版', '单音', '1-2 弦'],
    desc: '“新年好呀新年好呀”——同样只用前 3 品，练熟可以跟着和弦进行弹。',
    build() {
      const C = [1, 4], D = [3, 4], Ed = [0, 5], F = [1, 5], G = [3, 5];
      const phrase = [
        [Q(C), Q(C), Q(C), Q(G)],
        [Q(Ed), Q(Ed), Q(Ed), Q(C)],
        [Q(C), Q(Ed), Q(G), Q(G)],
        [Q(F), Q(Ed), H(D)],
      ];
      return [...phrase, ...phrase];
    },
  },
  {
    id: 'jingle-bells', title: '铃儿响叮当', artist: '公版旋律', level: '初级', minutes: 3, bpm: 104,
    tags: ['公版', '单音', '节奏'],
    desc: '耳熟能详的旋律，注意第三小节开始每拍换音，先把拍子弹稳。',
    build() {
      const Ed = [0, 5], F = [1, 5], G = [3, 5], D = [3, 4], C = [1, 4];
      return [
        [Q(Ed), Q(Ed), H(Ed)],
        [Q(Ed), Q(Ed), H(Ed)],
        [Q(Ed), Q(G), Q(C), Q(D)],
        [W(Ed)],
        [Q(F), Q(F), H(F)],
        [Q(F), Q(F), H(F)],
        [Q(F), Q(Ed), Q(Ed), Q(Ed)],
        [Q(Ed), Q(D), Q(D), Q(Ed)],
        [H(D), H(G)],
      ];
    },
  },
  {
    id: 'farewell', title: '送别', artist: '李叔同 词 · 曲调公有', level: '中级', minutes: 3, bpm: 80,
    tags: ['公版', '旋律', '换弦'],
    desc: '在 1 弦 3~8 品与 2 弦之间换弦的经典旋律，练跨弦连贯和长音的稳定。',
    build() {
      const G = [3, 5], Ed = [0, 5], C5 = [8, 5], A = [5, 5], C = [1, 4], D = [3, 4], B = [7, 5];
      const a = [
        [Q(G), Q(Ed), Q(G), Q(C5)],
        [Q(A), Q(C5), H(G)],
        [Q(G), Q(C), Q(D), Q(Ed)],
        [Q(D), Q(C), H(D)],
      ];
      return [
        ...a,
        [Q(G), Q(Ed), Q(G), Q(C5)],
        [Q(A), Q(C5), Q(B), Q(G)],
        [Q(G), Q(C), Q(D), Q(Ed)],
        [Q(D), H(C), R(4)],
      ];
    },
  },
  {
    id: 'greensleeves', title: '绿袖子', artist: '英格兰民谣（公版）', level: '中级', minutes: 4, bpm: 84,
    tags: ['公版', 'A 小调', '旋律'],
    desc: 'A 小调的古老旋律，音符在 3、2、1 弦之间来回，适合练“换弦不碰响别的弦”。',
    build() {
      const A3 = [2, 3], C = [1, 4], D = [3, 4], Ed = [0, 5], F = [1, 5], G3 = [0, 3], B = [0, 4];
      return [
        [Q(A3), Q(C), Q(D), Q(Ed)],
        [Q(F), Q(Ed), H(D)],
        [Q(B), Q(G3), Q(A3), Q(B)],
        [Q(C), Q(A3), H(A3)],
        [Q(A3), Q(C), Q(D), Q(Ed)],
        [Q(F), Q(Ed), H(D)],
        [Q(B), Q(G3), Q(A3), Q(B)],
        [H(A3), R(2)],
      ];
    },
  },

  /* ---------------- 原创练习曲 ---------------- */
  {
    id: 'warmup-1234', title: '爬格热身 1234', artist: '原创练习', level: '初级', minutes: 2, bpm: 80,
    tags: ['原创', '爬格', '热身'],
    desc: '每根弦上 1-2-3-4 品依次弹，再逐弦往上换。热身神器，先慢后快。',
    build() {
      const b = (s) => [Q([1, s]), Q([2, s]), Q([3, s]), Q([4, s])];
      const d = (s) => [Q([4, s]), Q([3, s]), Q([2, s]), Q([1, s])];
      return [b(0), b(1), b(2), b(3), b(4), b(5), d(5), d(4)];
    },
  },
  {
    id: 'pent-lick', title: '五声小乐句', artist: '原创练习', level: '中级', minutes: 3, bpm: 78,
    tags: ['原创', 'A 小调五声', '乐句'],
    desc: 'A 小调五声第一把位串联的小旋律，八分音符为主，先跟着光标慢弹。',
    build() {
      return [
        [
          E8([5, 0]), E8([8, 0]), E8([5, 1]), E8([7, 1]),
          E8([5, 2]), E8([7, 2]), E8([7, 3]), E8([5, 3]),
        ],
        [E8([7, 2]), E8([5, 2]), E8([7, 1]), E8([5, 1]), Q([5, 0]), R(4)],
      ];
    },
  },
  {
    id: 'pent-box', title: '五声把位上下行', artist: '原创练习', level: '中级', minutes: 3, bpm: 76,
    tags: ['原创', 'A 小调五声', '把位'],
    desc: '5 品第一把位从低音 E 弦一路爬到高音 e 弦再原路返回，每个音都交替拨弦。',
    build() {
      const up = [[5, 0], [8, 0], [5, 1], [7, 1], [5, 2], [7, 2], [5, 3], [7, 3], [5, 4], [8, 4], [5, 5], [8, 5]];
      const down = [...up].reverse();
      const all = [...up, ...down];
      return [
        all.slice(0, 8).map((n) => E8(n)),
        all.slice(8, 16).map((n) => E8(n)),
        all.slice(16, 24).map((n) => E8(n)),
      ];
    },
  },
  {
    id: 'hammer-vibrato', title: '击勾弦与揉弦', artist: '原创练习', level: '中级', minutes: 3, bpm: 72,
    tags: ['原创', '击勾弦', '揉弦'],
    desc: '3 弦 5/7 品来回击勾弦（标了 h 的地方右手不用再拨），后面两小节练长音揉弦。',
    build() {
      const ham = (f) => NOTE(8, ['h'], [f, 3]);
      const trill = [ham(5), ham(7), ham(5), ham(7), ham(5), ham(7), ham(5), ham(7)];
      return [
        trill,
        trill,
        [HB(['v'], [7, 3]), Q([5, 3]), Q([7, 3])],
        [HB(['v'], [5, 3]), H([5, 3])],
      ];
    },
  },
  {
    id: 'power-riff', title: '强力和弦进行', artist: '原创练习', level: '中级', minutes: 3, bpm: 96,
    tags: ['原创', '强力和弦', '摇滚'],
    desc: 'E5 → G5 → A5 → E5。三个音一起扫，注意把不弹的弦护住；开“Rock”音色练更带感。',
    build() {
      const E5 = [[0, 0], [2, 1], [2, 2]];
      const G5 = [[3, 0], [5, 1], [5, 2]];
      const A5 = [[0, 1], [2, 2], [2, 3]];
      return [
        [H(...E5), H(...E5)],
        [Q(...E5), Q(...E5), H(...E5)],
        [H(...G5), H(...G5)],
        [Q(...G5), Q(...G5), H(...G5)],
        [H(...A5), H(...A5)],
        [Q(...A5), Q(...A5), H(...A5)],
        [Q(...E5), Q(...G5), Q(...A5), Q(...E5)],
        [H(...E5), H(...E5)],
      ];
    },
  },
  {
    id: 'blues-boogie', title: '12 小节布鲁斯（A 调 Boogie）', artist: '原创练习', level: '进阶', minutes: 5, bpm: 92,
    tags: ['原创', '布鲁斯', '八分音符'],
    desc: '最经典的 12 小节布鲁斯走向，全部在 A / D / E 三根低音弦上弹八分音符 Boogie 音型。',
    build() {
      const A = [[0, 1], [3, 1], [4, 1], [3, 1], [0, 1], [3, 1], [4, 1], [5, 1]];
      const D = [[0, 2], [3, 2], [4, 2], [3, 2], [0, 2], [3, 2], [4, 2], [5, 2]];
      const Ed = [[0, 0], [3, 0], [4, 0], [3, 0], [0, 0], [3, 0], [4, 0], [5, 0]];
      const bar = (pat) => [E8(pat[0]), E8(pat[1]), E8(pat[2]), E8(pat[3]), E8(pat[4]), E8(pat[5]), E8(pat[6]), E8(pat[7])];
      return [bar(A), bar(A), bar(A), bar(A), bar(D), bar(D), bar(A), bar(A), bar(Ed), bar(D), bar(A), bar(Ed)];
    },
  },

  /* ---------------- 技巧示范（原创） ---------------- */
  {
    id: 'tech-slide', title: '滑弦示范：单音滑弦与揉弦收尾', artist: '原创练习', level: '初级', minutes: 2, bpm: 84,
    tags: ['原创', '滑弦', '揉弦', '技巧'],
    desc: '每个标了滑弦的音都“滑”到下一个品：手指按住弦别松，滑到目标品再弹响；最后一小节用揉弦收尾。',
    build() {
      const s = (f) => NOTE(8, ['sl'], [f, 3]);
      return [
        [s(5), E8([7, 3]), s(7), E8([9, 3]), s(9), E8([7, 3]), s(7), E8([5, 3])],
        [s(5), E8([8, 4]), s(8), E8([5, 4]), s(5), E8([8, 4]), s(8), E8([5, 4])],
        [HB(['v'], [7, 3]), Q([5, 3]), Q([7, 3])],
        [E8([7, 3]), E8([5, 3]), Q([7, 3]), Q([5, 3]), R(4)],
      ];
    },
  },
  {
    id: 'tech-bend', title: '推弦与揉弦示范：半音 / 全音', artist: '原创练习', level: '中级', minutes: 3, bpm: 76,
    tags: ['原创', '推弦', '揉弦', '技巧'],
    desc: '3 弦 7 品为核心：第 1 小节推半音、第 2 小节推全音、第 3 小节推上去揉弦、第 4 小节推上去再放回。用三根手指一起推、手腕发力。',
    build() {
      return [
        [NOTE(2, ['b (0 1)'], [7, 3]), H([7, 3])],
        [NOTE(2, ['b (0 2)'], [7, 3]), H([7, 3])],
        [HB(['v'], [7, 3]), Q([5, 3]), Q([7, 3])],
        [NOTE(2, ['b (0 2 0)'], [7, 3]), Q([5, 3]), Q([3, 3])],
      ];
    },
  },
  {
    id: 'tech-rhythm-funk', title: '节奏与切分：闷音律动', artist: '原创练习', level: '中级', minutes: 3, bpm: 96,
    tags: ['原创', '节奏', '闷音', '切分'],
    desc: '低音 E 上的闷音律动：闷闷开、闷闷闷开闷，还有带十六分休止的切分。掌根放在琴桥附近，“闷”要短促、开放音要亮。',
    build() {
      const m = () => NOTE(8, ['pm'], [0, 0]);
      const o = () => E8([0, 0]);
      const m16 = () => NOTE(16, ['pm'], [0, 0]);
      const o16 = () => NOTE(16, [], [0, 0]);
      return [
        [m(), m(), o(), m(), m(), m(), o(), m()],
        [m(), m(), R(8), m(), m(), m(), R(16), m16(), m()],
        [m(), o(), m(), o(), m(), m(), o(), m()],
        [m(), R(16), o16(), m(), m(), m(), m(), m(), m()],
      ];
    },
  },

  /* ---------------- 经典 Riff（教学节选 · 简化练习版，原曲版权归原作者） ---------------- */
  {
    id: 'riff-smoke', title: 'Smoke on the Water · 经典 Riff', artist: 'Deep Purple · 教学节选', level: '初级', minutes: 2, bpm: 112,
    tags: ['经典 Riff', '摇滚', '节选'],
    desc: '摇滚史上最著名的四音动机（简化旋律版，在 4 弦上弹）。先把 5-5-8-5-8-10 弹得均匀，再开“Rock”音色跟伴奏。',
    build() {
      const b1 = [E8([5, 2]), E8([5, 2]), Q([8, 2]), E8([5, 2]), E8([8, 2]), Q([10, 2])];
      const b2 = [E8([5, 2]), E8([5, 2]), Q([8, 2]), E8([5, 2]), Q([10, 2]), E8([8, 2])];
      return [b1, b2, b1, b2];
    },
  },
  {
    id: 'riff-seven', title: 'Seven Nation Army · 经典 Riff', artist: 'The White Stripes · 教学节选', level: '初级', minutes: 2, bpm: 124,
    tags: ['经典 Riff', '摇滚', '节选'],
    desc: '一根 5 弦就能弹的“体育场合唱”riff（简化版）。八分音符要稳，重复音可以用闷音处理，更有律动。',
    build() {
      const b1 = [E8([7, 1]), E8([7, 1]), E8([10, 1]), E8([7, 1]), E8([5, 1]), E8([3, 1]), Q([2, 1])];
      const b2 = [E8([3, 1]), E8([5, 1]), Q([7, 1]), E8([5, 1]), E8([3, 1]), Q([2, 1])];
      return [b1, b2, b1, b2];
    },
  },
  {
    id: 'riff-iron-man', title: 'Iron Man · 经典 Riff', artist: 'Black Sabbath · 教学节选', level: '中级', minutes: 2, bpm: 96,
    tags: ['经典 Riff', '重金属', '节选'],
    desc: '6 弦上的沉重riff（简化版）：0-3-0-3 的低音推进。开“Metal”音色、右手轻护弦，每个音都要整齐。',
    build() {
      const b1 = [E8([0, 0]), E8([3, 0]), E8([0, 0]), E8([3, 0]), Q([0, 0]), Q([3, 0])];
      const b2 = [E8([0, 0]), E8([3, 0]), E8([5, 0]), E8([3, 0]), Q([0, 0]), Q([0, 0])];
      return [b1, b2, b1, b2];
    },
  },
  {
    id: 'riff-back-in-black', title: 'Back in Black · 经典 Riff', artist: 'AC/DC · 教学节选', level: '中级', minutes: 2, bpm: 94,
    tags: ['经典 Riff', '摇滚', '强力和弦', '节选'],
    desc: 'E5 强力和弦的经典节奏动机（简化版）。换和弦时左手先到位、右手再扫下去，把不弹的弦护住。',
    build() {
      const E5 = [[0, 0], [2, 1], [2, 2]];
      const D5 = [[5, 1], [7, 2], [7, 3]];
      const G5 = [[3, 0], [5, 1], [5, 2]];
      const A5 = [[0, 1], [2, 2], [2, 3]];
      return [
        [Q(...E5), Q(...E5), H(...E5)],
        [H(...E5), Q(...E5), Q(...E5)],
        [Q(...E5), Q(...E5), H(...D5)],
        [Q(...G5), Q(...A5), H(...E5)],
      ];
    },
  },
  {
    id: 'riff-paranoid', title: 'Paranoid · 经典 Riff', artist: 'Black Sabbath · 教学节选', level: '中级', minutes: 2, bpm: 150,
    tags: ['经典 Riff', '重金属', '节选'],
    desc: '快速的 E 小调 riff（简化版）：0-3-5-3 来回跑。先放慢到 60% 跟着光标弹，稳了再提速。',
    build() {
      const pat = () => [E8([0, 0]), E8([3, 0]), E8([5, 0]), E8([3, 0]), E8([0, 0]), E8([3, 0]), E8([5, 0]), E8([3, 0])];
      return [pat(), pat(), pat(), [E8([5, 0]), E8([3, 0]), E8([0, 0]), E8([3, 0]), E8([0, 0]), E8([3, 0]), Q([0, 0])]];
    },
  },
  {
    id: 'riff-sandman', title: 'Enter Sandman · 经典 Riff', artist: 'Metallica · 教学节选', level: '中级', minutes: 2, bpm: 123,
    tags: ['经典 Riff', '重金属', '闷音', '节选'],
    desc: '标志性的低音 E 闷音推进（简化版）：大段掌根闷音后接开放重音。掌根压在琴桥附近，闷音要短、要齐。',
    build() {
      const m = () => NOTE(8, ['pm'], [0, 0]);
      const o = () => E8([0, 0]);
      return [
        [m(), m(), m(), m(), o(), m(), m(), m()],
        [m(), m(), m(), m(), o(), m(), m(), m()],
        [m(), m(), m(), o(), m(), m(), o(), m()],
        [o(), m(), o(), m(), H([0, 0])],
      ];
    },
  },
];

export const SCORES = RAW.map((s) => ({
  id: s.id,
  title: s.title,
  artist: s.artist,
  level: s.level,
  minutes: s.minutes,
  bpm: s.bpm,
  tags: s.tags,
  desc: s.desc,
  tex: buildScoreTex({ title: s.title, artist: s.artist, tempo: s.bpm, ts: s.ts || [4, 4], bars: s.build() }),
}));

export function getScore(id) {
  return SCORES.find((s) => s.id === id) || null;
}
