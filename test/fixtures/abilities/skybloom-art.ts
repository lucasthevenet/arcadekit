import { islands, type Island, type Model } from "./abilities.ts"

type Brush = CanvasRenderingContext2D
type Paint = string | CanvasGradient
/** What the art needs of the commit it draws: the garden, and where the display is between two ticks. */
interface Frame {
  readonly model: Model
  readonly tick: number
  readonly alpha: number
}
export const width = 1080, height = 650
const tau = Math.PI * 2
const positions = [[192, 360], [540, 310], [888, 360]] as const

function shape(c: Brush, color: Paint, path: string) {
  c.fillStyle = color
  c.fill(new Path2D(path))
}
function line(c: Brush, color: string, size: number, path: string) {
  c.strokeStyle = color
  c.lineCap = "round"
  c.lineWidth = size
  c.stroke(new Path2D(path))
}
function oval(c: Brush, color: Paint, x: number, y: number, rx: number, ry = rx, angle = 0) {
  c.beginPath()
  c.ellipse(x, y, rx, ry, angle, 0, tau)
  c.fillStyle = color
  c.fill()
}
function blend(c: Brush, top: number, bottom: number, ...colors: string[]) {
  const g = c.createLinearGradient(0, top, 0, bottom)
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}
function glow(c: Brush, x: number, y: number, radius: number, color: string) {
  const light = c.createRadialGradient(x, y, 0, x, y, radius)
  light.addColorStop(0, color)
  light.addColorStop(1, color.slice(0, 7) + "00")
  oval(c, light, x, y, radius)
}
function star(c: Brush, x: number, y: number, size: number, color: string) {
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  shape(c, color, "M0 -1Q.1 -.1 .75 0Q.1 .1 0 1Q-.1 .1 -.75 0Q-.1 -.1 0 -1")
  c.restore()
}
function cache(w: number, h: number, draw: (c: Brush) => void) {
  const surface = document.createElement("canvas")
  surface.width = w * 2
  surface.height = h * 2
  const c = surface.getContext("2d")!
  c.scale(2, 2)
  draw(c)
  return surface
}

function cloud(c: Brush, x: number, y: number, s: number, shade: string, light: string) {
  c.save()
  c.translate(x, y)
  c.scale(s, s)
  const top = "M-124 0Q-117 -15 -80 -11Q-66 -47 -27 -36C-6 -95 54 -70 59 -28Q92 -34 100 -8Q129 -12 139 0Z"
  shape(c, shade, top)
  c.translate(-5, -5)
  shape(c, light, top)
  oval(c, light, -104, 7, 40, 3)
  oval(c, shade, 40, 12, 48, 3)
  c.restore()
}

function sky(c: Brush) {
  c.fillStyle = blend(c, 0, 525, "#3989da", "#72caed", "#b6e6ed", "#ffedc2", "#ffb691")
  c.fillRect(0, 0, width, height)
  glow(c, 735, 201, 228, "#ffef9ef2")
  oval(c, "#fff5bc6b", 735, 201, 69)
  oval(c, "#fffad5", 735, 201, 55)
  for (let i = 0; i < 11; i++) {
    const x = (i * 173) % width
    cloud(c, x, 50 + i * 71 % 208, 0.24 + i % 4 * 0.16, "#ddf5fb6e", "#fffef3aa")
  }
  for (const [x, y, s] of [[35,280,1.6],[330,246,0.76],[770,257,0.85],[1040,259,1.28]] as const) {
    cloud(c, x, y, s, "#cee8f7", "#fff9eb")
  }
  // Distant sky islands and waterfalls.
  for (const [x, y, s] of [[55,303,1.4],[384,270,0.65],[701,306,0.82],[1018,274,1.2]] as const) {
    c.save()
    c.translate(x, y)
    c.scale(s, s)
    shape(c, "#789ebbc9", "M-56 0L-30 56L-9 62L2 82L11 48L34 46L57 0Z")
    shape(c, "#95beb8", "M-58 0Q-50 -15 -27 -12Q-13 -47 19 -24Q37 -34 61 0Z")
    for (const dx of [-23,-8,12]) {
      const h = 45 + dx
      c.fillStyle = "#72a9ad"
      c.fillRect(dx-2,-h,4,h-10)
      oval(c, "#78b0b1", dx, -h, 14, 21)
    }
    shape(c, blend(c, 0, 100, "#f2fffcca", "#e3fff900"), "M-31 0L-34 132H-10L-19 0M26 0L19 138H30L32 0")
    c.restore()
  }
  shape(c, "#91b7d6", "M0 411L91 342L190 395L353 326L475 406L610 334L775 394L970 309L1080 301V654H0Z")
  for (const [row, color] of ["#ffe2c3", "#ffebcf", "#fff6dd"].entries()) {
    const y = 454 + row * 96
    c.fillStyle = color
    c.fillRect(0, y, width, height - y)
    for (let i = -1; i <= 12; i++) {
      const x = i*96 + row*41
      const r = 84 + 35*Math.sin(i*2.6 + row)
      oval(c, color, x, y, r*1.26, r)
      oval(c, "#ffd2b0", x + 37, y + 10*Math.sin(x), r*.38, 3)
    }
  }
  for (const [x, y, s] of [[286,148,1],[314,166,.66],[345,138,.7],[819,119,1],[797,105,.8]] as const) {
    c.save()
    c.translate(x, y)
    c.scale(s,s)
    line(c, "#396897", 3, "M-12 -4Q-4 -5 0 3Q5 -5 12 -4")
    c.restore()
  }
}

function leaf(c: Brush, x: number, y: number, angle: number, size: number, light: string, dark: string) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.scale(size, size)
  shape(c, dark, "M0 0Q-14 -18 10 -32Q22 -15 0 0")
  shape(c, light, "M0 0Q-14 -18 10 -32L1 -11Z")
  c.restore()
}
function flower(c: Brush, x: number, y: number, r: number, color: string) {
  for (let i = 0; i < 5; i++) {
    const a = i * tau / 5
    oval(c, color, x+r*Math.cos(a), y+r*Math.sin(a), r*.87)
  }
  oval(c, "#ffbd48", x, y, r*.83)
}

function island(c: Brush, id: Island) {
  c.translate(158, 60)
  // The same grassy shelf sits over different broken facets and trailing plants.
  shape(c, "#3d3d62","M-130 2L-95 65L-63 76L-49 99L-25 102L-9 136L17 113L41 107L55 83L87 74L117 40L133 1Z")
  shape(c, "#795166","M-128 3L-92 58L-55 65L-33 88L-15 87L-30 26Z")
  shape(c, "#9a6269","M-129 5L-91 54L-82 21L-40 61L-54 22Z")
  shape(c, "#604364","M-54 32L-42 76L-11 119L-7 74L19 43L79 44L97 21Z")
  shape(c, "#514369","M16 114L24 71L45 42L78 37L63 66L52 63L40 91Z")
  shape(c, "#352e56","M24 70L46 43L41 62M-13 134L-7 83L7 110M-81 49L-61 72L-65 31Z")
  for (let i = 0; i < 9; i++) {
    const x = -108 + i*27
    const h = 31 + (i * 31 + 23 * id) % 43
    line(c, "#19575d", 3, `M${x} 12q8 ${h*.45} 0 ${h}`)
    for (let y = 18; y < h + 16; y += 9) leaf(c, x+3, y, y%2 ? 2.2 : 3.4, .5, "#63bc6d", "#248768")
  }
  oval(c, "#214e58", 0, 3, 140, 37)
  for (let i = -5; i <= 5; i++) {
    const x = i * 24
    const y = 18 - i*i*.65
    oval(c, i%2 ? "#328c62" : "#327b5b", x,y,22,17+(i+id+6)%4*3)
  }
  oval(c, "#59b96a", 0, -3, 142, 33)
  oval(c, "#bddd58", 0, -9, 135, 27)
  oval(c, "#e5ed75", -5, -11, 119, 21)
  for (let i = 0; i < 20; i++) {
    const x = (i * 97 + id * 53)%238-118
    oval(c, i%2 ? "#b6d84b" : "#fff9a2", x, 4 + Math.sin(i * 6.7)*8, 5, 2)
  }
  for (const side of [-1, 1]) {
    c.save()
    c.scale(side, 1)
    for (let i=0; i<8; i++) {
      const x = 78 + i*7, s = .55 + (i*13+id)%5*.11
      leaf(c, x,-8, i*.25-1.1, s, i%2 ? "#87d254":"#60bf57", "#238561")
    }
    oval(c,"#66bf52",108,-9,22,9)
    for (let i=0;i<4;i++) flower(c,76+i*13,-6+Math.cos(i*4)*6,i%2 ? 4.2:3.2, i%2 ? "#fff9df" : "#ff8366")
    c.restore()
  }
}

function tree(c: Brush, growth: number, bloomed: boolean, id: Island, t: number) {
  c.save()
  c.scale(1 + growth*.12, 1 + growth*.18)
  c.rotate(Math.sin(t / 58 + id*3) * .025)
  shape(c,"#633c48","M-39 2Q-15 -6 -22 -39L-27 -59Q-6 -81 26 -58Q13 -12 36 0L17 -1L11 6L-6 1L-19 5L-20 0Z")
  shape(c,"#b26040","M-30 0Q-13 -10 -20 -46L-24 -56Q-4 -70 21 -57Q12 -19 28 0L13 -5L9 2L-5 -4L-16 2L-16 -6Z")
  shape(c,"#e69051","M-25 -2Q-10 -15 -21 -55H12Q7 -26 15 -7L4 -12L8 1L-8 -12L-15 -1L-13 -11Z")
  shape(c,"#ffc372","M-17 -46Q-7 -10 -21 -5L-13 -22L-10 -16L-4 -44Z")
  oval(c,"#753b3c",-1,-48,21,9)
  for (const x of [-10,10]) {
    oval(c, "#f47d69", x*1.35, -21, 4, 2.5)
    if (t % 215 < 6 && t > 6) line(c,"#332841",2,`M${x-3} -26h6`)
    else {
      oval(c,"#35243a",x,-27,3.3,4.7)
      oval(c,"white",x+.7,-29,1.2)
    }
  }
  line(c, "#532332", 2, "M-4 -22Q0 -17 4 -22")
  if (growth === 0) {
    for (const side of [-1,1]) {
      c.save()
      c.scale(side, 1)
      c.rotate(side*.07*Math.sin(t/43))
      leaf(c, 0,-46,.87,1.6,"#b4e759","#237d53")
      leaf(c, 0,-46,.87,1.42,"#b4e759","#5ec655")
      line(c,"#3c9f58",2.6,"M1 -47Q21 -62 38 -61")
      c.restore()
    }
    leaf(c, -3,-50,-.34,1.2,"#d8f574","#73cb4c")
  } else {
    const green = ["#197964","#2b9d5b","#5abc55","#95d752","#cbed65"]
    const colors = [
      ["#a74164","#ce4d70","#f2708a","#ff99a2","#ffc5ac"],
      ["#bf602e","#dc8739","#f6ae3e","#ffd355","#fff68a"],
      ["#76509a","#955fc8","#b988f8","#d9a2fb","#f5cbff"]
    ] as const
    const palette = bloomed ? colors[id] : green
    const radius = 18 + growth*3
    for (const [x,y,i] of [[-24,-58,0],[24,-59,0],[0,-63,0],[-42,-66,1],[44,-68,1],
      [-26,-78,2],[22,-80,2],[1,-65,2],[-4,-92,3],[33,-80,3],[-41,-78,3]] as const) {
      oval(c,palette[i]!,x*radius/27,y,radius,radius*.83)
    }
    oval(c,palette[4]!, -10,-102,16,7,-.22)
    const buds = [[-46,-79],[-37,-64],[-31,-87],[-21,-73],[-14,-56],[-6,-97],[2,-81],
      [7,-63],[18,-89],[26,-74],[34,-58],[41,-85],[51,-68]] as const
    for (const [i, [dx, y]] of buds.entries()) {
      const x = dx * radius/27
      if (bloomed) flower(c,x,y,2.3+(i+id)%3,"#fffae1")
      else oval(c, i%2 ? "#c8ed5f" : "#74cb59",x,y,5,2.9,i)
    }
  }
  c.restore()
}

function rain(c: Brush, age: number) {
  c.save()
  c.globalAlpha = Math.max(0,Math.min(1, age/6, (60-age)/18))
  cloud(c, 0,-127,.64,"#5b8dcc","#b5e1ff")
  for (let i = 0; i < 26; i++) {
    const x = (i * 73 % 149) - 74, y = -116 + ((age*6+i*37)%107)
    line(c,i%3 ? "#58c5ff" : "#fcffff", 3,`M${x} ${y}l-3 9`)
  }
  c.restore()
}
function sunbeam(c: Brush, t: number) {
  shape(c, blend(c,-338,22,"#fff79000","#ffffb4ba","#ffed75d9"), "M-24 -355H65L88 0H-88Z")
  for (let i=0;i<14;i++) {
    const x = (i*37%117)-58, y = -186 + (i*43+t*2)%180
    star(c,x,y,5 + Math.sin(i+t*.2)*4,"#fffde2")
  }
}

export function garden() {
  const back = cache(width, height, sky)
  const ledges = islands.map(id => cache(316,210,c => island(c, id)))
  return (c: Brush, model: Frame["model"], { tick, alpha }: Pick<Frame, "tick" | "alpha">, selected: Island, reduced: boolean) => {
    const time = tick + alpha
    const t = reduced ? 27 : time
    const active = model.spells.active?.request
    const age = model.bloomedAt === null ? -1 : time - model.bloomedAt
    c.drawImage(back, 0, 0, width, height)
    for (let i=0;i<35;i++) {
      const x = (i*239 + t*.22)%width, y = 88 + i*67%406 + 13*Math.sin(i + t/49)
      star(c,x,y,3+2*Math.cos(t/20+i),"#fffad3")
    }
    for (const id of islands) {
      const [x,y] = positions[id]
      const plot = model.trees[id]
      const chosen = id === selected && age < 0 && active?._tag !== "Bloom"
      const watering = plot.wateredAt === null ? -1 : time - plot.wateredAt
      const growing = plot.grewAt === null ? -1 : time - plot.grewAt
      const beam = active?._tag === "Sunbeam" && active.target === id
      c.save()
      c.translate(x,y + 5*Math.sin(t/45+id*2))
      for (let i=0;i<4;i++) {
        const ox = (i%2 ? 1 : -1)*(60+i*18)
        c.save()
        c.translate(ox, 62 + 12*i + Math.cos(i+t/24)*5)
        c.rotate(i + Math.sin(i+t/48)*.3)
        shape(c, "#564770","M-8 -6L7 -9L13 2L0 14L-8 6Z")
        shape(c, "#a27684","M-8 -6L7 -9L-3 2L-8 6Z")
        c.restore()
      }
      if (chosen || beam) glow(c, 0,-54,174,"#ffec5dcc")
      c.drawImage(ledges[id]!, -158,-60,316,210)
      if (chosen) {
        c.strokeStyle = "#ffb334"
        c.lineWidth = 10
        c.beginPath()
        c.ellipse(0,-6,147,42,0,0,tau)
        c.stroke()
        c.lineWidth = 4
        c.strokeStyle = "#fffbe2"
        c.stroke()
      }
      if (beam || active?._tag === "Bloom") sunbeam(c,t)
      oval(c, plot.wateredAt === null ? "#7ab642a8":"#51c9be", 0,-5,56,10)
      c.save()
      c.translate(0,-7)
      if (!reduced && growing >= 0 && growing < 20) {
        const a = Math.sin(growing*Math.PI/10) * (1-growing/20)
        c.scale(1-.1*a,1+.14*a)
      }
      tree(c,plot.growth,age >= 0,id,t+id*45)
      c.restore()
      if (watering >= 0 && watering < 60) rain(c, reduced ? 18 : watering)
      if (chosen && !beam && !(watering >= 0 && watering < 60)) {
        c.save()
        c.translate(0,-134 - plot.growth*23 + 4*Math.sin(t/13))
        shape(c, "#a85b34", "M-18 -10H18L0 12Z")
        shape(c, "#fffbe0", "M-18 -14H18L0 8Z")
        shape(c, "#ffae24", "M-11 -11H11L0 2Z")
        c.restore()
      }
      if (age >= 0) {
        for (let i=0;i<30;i++) {
          const a = (i*61%93) + t*.65
          const px = 125*Math.sin(i*7 + a*.012)
          const py = ((a+i*197)%265)-231
          oval(c,["#fffde0","#ffa3bd","#fff477"][i%3]!,px,py,4,2.4,i+a*.024)
        }
      }
      c.restore()
    }
    if (!reduced && age >= 0 && age < 28) {
      c.fillStyle = `rgba(255,255,218,${.62*(1-age/28)})`
      c.fillRect(0,0,width,height)
    }
  }
}
