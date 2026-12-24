import { chart } from "./navigation.ts"

// All sprites share a two-pixel backing scale. Rules use cell coordinates only.
type Brush = CanvasRenderingContext2D
export const cell = 50
export const width = chart.width * cell, height = chart.height * cell

export function paint(w: number, h: number, draw: (c: Brush) => void) {
  const image = document.createElement("canvas")
  image.width = w * 2
  image.height = h * 2
  const c = image.getContext("2d")!
  c.scale(2, 2)
  c.lineCap = c.lineJoin = "round"
  draw(c)
  return image
}

function ellipse(c: Brush, x: number, y: number, rx: number, ry: number, color: string) {
  c.fillStyle = color
  c.beginPath()
  c.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI)
  c.fill()
}
function shape(c: Brush, color: string, ...xy: number[]) {
  c.fillStyle = color
  c.beginPath()
  for (let i = 0; i < xy.length; i += 2) c.lineTo(xy[i]!, xy[i + 1]!)
  c.closePath()
  c.fill()
}
function rect(c: Brush, color: string, x: number, y: number, w: number, h: number, r = 0) {
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fillStyle = color
  c.fill()
}

function pine(c: Brush, x: number, y: number, scale: number) {
  c.save()
  c.translate(x, y)
  c.scale(scale, scale)
  ellipse(c, 3, 1, 10, 4, "#244c3c55")
  rect(c, "#814c35", -2, -10, 4, 12, 1)
  for (let i = 0; i < 3; i++) {
    const w = 13 - 2 * i, y = -5 - 7 * i
    shape(c, ["#12614c","#177c55","#28955c"][i]!, -w,y, 0,y-20, w,y, 0,y+3)
    shape(c, "#ffffff25", -w,y, 0,y-20, -2,y-3)
  }
  c.restore()
}

function lighthouse(c: Brush) {
  c.save()
  c.translate(925, 84)
  ellipse(c, 5, 2, 25, 7, "#28554659")
  rect(c, "#234454", -19, -7, 38, 10, 3)
  shape(c, "#fffbde", -16,-6, -9,-57, 9,-57, 16,-6)
  for (const y of [-19, -43]) {
    const w = 17 - Math.abs(y) * 0.14
    shape(c, "#f05b38", -w,y, w,y, w-1.5,y-11, -w+1.5,y-11)
  }
  shape(c, "#16415730", 8,-6, 4,-55, 9,-55, 16,-6)
  rect(c, "#18475a", -4, -18, 8, 13, 3)
  rect(c, "#18475a", -15, -59, 30, 5, 2)
  rect(c, "#174456", -10, -74, 20, 16, 1)
  rect(c, "#ffcf50", -7, -71, 14, 10, 1)
  rect(c, "#fffbd1", -5, -71, 5, 10, 1)
  shape(c, "#dd4734", -14,-74, 0,-84, 14,-74)
  c.restore()
}

export function terrain(c: Brush) {
  let seed = 191
  const random = () => (seed = Math.imul(seed, 16807) >>> 0) / 0x1_0000_0000
  const sea = c.createLinearGradient(0, 0, 260, height)
  sea.addColorStop(0, "#219db1")
  sea.addColorStop(1, "#126a90")
  c.fillStyle = sea
  c.fillRect(0, 0, width, height)
  const land = (x: number, y: number) => chart.rows[y]?.[x] === 0
  function each(draw: (x: number, y: number, col: number, row: number) => void) {
    chart.rows.forEach((row, j) => row.forEach((_, i) => draw((i + 0.5) * cell, (j + 0.5) * cell, i, j)))
  }
  // Rounded coastlines grow from the same tile mask used for collisions.
  for (const [r, dy, color] of [
    [43, 0, "#3edabc40"], [36, 0, "#55dfce66"], [30, 2, "#f2fff3cc"], [28, 4, "#be8349"],
    [28, 0, "#f3c572"], [26, -2, "#ffe2a0"], [21, -4, "#6ca658"], [20, -7, "#9acc66"]
  ] as const) {
    each((x, y, i, j) => {
      if (!land(i, j)) return
      ellipse(c, x, y + dy, r, r, color)
      if (land(i + 1, j)) rect(c, color, x, y + dy - r, cell, 2 * r)
      if (land(i, j + 1)) rect(c, color, x - r, y + dy, 2 * r, cell)
      if (land(i + 1, j) && land(i, j + 1) && land(i + 1, j + 1)) rect(c, color, x, y + dy, cell, cell)
    })
  }
  each((x, y, i, j) => {
    if (land(i, j)) {
      for (let k = 0; k < 17; k++) {
        const u = random() * 30 - 15, v = random() * 27 - 13
        ellipse(c, x + u, y + v - 5, 1 + random() * 2, 1.4, k % 3 ? "#79b353" : "#d6e86e")
      }
      if (i === 18 && j < 2) return
      if (random() < 0.82) {
        pine(c, x - 7, y - 4, 0.68 + random() * 0.44)
        if (random() < 0.65) pine(c, x + 8, y + 5, 0.48 + random() * 0.4)
      } else {
        ellipse(c, x + 4, y, 9, 6, "#647e68")
        ellipse(c, x + 3, y - 2, 8, 5, "#bac19b")
        ellipse(c, x - 5, y + 4, 5, 3.5, "#91a48c")
      }
      return
    }
    rect(c, (i + j) % 2 ? "#ffffff05" : "#00255c06", x - 25, y - 25, 50, 50)
    for (let k = 0; k < 3; k++) {
      rect(c, "#b1f9ea45", x + random() * 34 - 19, y + random() * 33 - 16, 3 + random() * 7, 1.6, 1)
    }
    if (chart.rows[j]![i] === 4) {
      rect(c, "#0e4e7880", x - 23, y - 23, 46, 46, 12)
      c.lineWidth = 2.5
      c.strokeStyle = "#89cee4"
      for (const v of [-7, 1, 9]) {
        c.beginPath()
        c.moveTo(x - 14, y + v)
        c.quadraticCurveTo(x - 9, y + v - 6, x - 4, y + v)
        c.quadraticCurveTo(x + 1, y + v + 6, x + 6, y + v)
        c.quadraticCurveTo(x + 10, y + v - 6, x + 14, y + v)
        c.stroke()
      }
    }
    ellipse(c, x - 25, y - 25, 1.5, 1.5, "#e3ffff50")
  })
  lighthouse(c)
  for (let j = 0; j < 8; j++) {
    const y = 383 + j * 7
    rect(c, "#78482e", 52, y, 46, 9, 2)
    rect(c, j % 2 ? "#d99550" : "#e2a862", 52, y, 46, 6, 1)
    if (j % 3 === 0) for (const x of [55, 95]) ellipse(c, x, y + 2, 3, 3, "#72462f")
  }
}

export function buoy(c: Brush) {
  c.translate(25, 25)
  ellipse(c, 1, 9, 19, 7, "#b0ede5")
  ellipse(c, 1, 8, 16, 5, "#0d5977")
  ellipse(c, 0, 6, 13, 5, "#9e3932")
  ellipse(c, 0, 3, 13, 5, "#f45e38")
  shape(c, "#fffcdb", -8,2, -5,-13, 5,-13, 8,2)
  shape(c, "#f45e38", -6,-8, -5,-14, 5,-14, 6,-8)
  ellipse(c, 0, -15, 4, 4, "#ffbd4d")
}

export function flag(c: Brush) {
  c.translate(30, 46)
  ellipse(c, 0, 0, 20, 10, "#fdf2bc")
  ellipse(c, 0, 0, 15, 7, "#eb6045")
  rect(c, "#233f53", -4, -40, 4, 42, 2)
  shape(c, "#ffffff", 0,-39, 28,-29, 0,-17)
  shape(c, "#ff4c31", 0,-37, 23,-29, 0,-20)
  ellipse(c, -2, -40, 3, 3, "#ffdd75")
}

export function boat(c: Brush, heading: number) {
  c.translate(35, 35)
  c.rotate(heading)
  ellipse(c, 0, 3, 27, 16, "#10476566")
  shape(c, "#133e56", -24,-13, 8,-13, 26,-4, 29,0, 26,4, 8,13, -24,13)
  shape(c, "#fffce8", -22,-11, 8,-11, 26,0, 8,11, -22,11)
  shape(c, "#ed6b43", -20,-8, 7,-8, 21,0, 7,8, -20,8)
  rect(c, "#124864", -10, -9, 18, 18, 4)
  rect(c, "#fff8d4", -10, -9, 14, 18, 3)
  rect(c, "#ffc43c", -9, -8, 11, 16, 2)
  rect(c, "#193a46", -18, -5, 6, 10, 2)
  for (const y of [-12, 12]) rect(c, "#1b4352", -14, y - 2, 6, 4, 2)
}
