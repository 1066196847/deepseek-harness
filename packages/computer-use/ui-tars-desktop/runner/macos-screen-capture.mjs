// CoreGraphics screen capture for the macOS GUI agent runner.
//
// libnut's prebuilt full-display capture overruns its bitmap buffer when an
// external display changes the main display's bounds or scale factor, killing
// the runner with SIGBUS inside copyMMBitmapFromDisplayInRect.
// CGDisplayCreateImage captures one display into a correctly sized bitmap, so
// capture stays safe with any display arrangement. Mouse and keyboard stay on
// libnut; only grabScreen is replaced.
import koffi from 'koffi'
import { ColorMode, Image } from '@computer-use/nut-js'

const CORE_GRAPHICS = '/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics'
const CORE_FOUNDATION = '/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation'

const CGPoint = koffi.struct('CGPoint', { x: 'double', y: 'double' })
const CGSize = koffi.struct('CGSize', { width: 'double', height: 'double' })
const CGRect = koffi.struct('CGRect', { origin: CGPoint, size: CGSize })

const cg = koffi.load(CORE_GRAPHICS)
const cf = koffi.load(CORE_FOUNDATION)
const memcpy = koffi.load('/usr/lib/libSystem.B.dylib').func('void *memcpy(void *dst, const void *src, size_t n)')

const mainDisplayID = cg.func('uint32_t CGMainDisplayID()')
const displayBounds = cg.func('CGRect CGDisplayBounds(uint32_t display)')
const displayCreateImage = cg.func('void *CGDisplayCreateImage(uint32_t display)')
const imageGetWidth = cg.func('size_t CGImageGetWidth(void *image)')
const imageGetHeight = cg.func('size_t CGImageGetHeight(void *image)')
const imageGetBytesPerRow = cg.func('size_t CGImageGetBytesPerRow(void *image)')
const imageGetBitsPerPixel = cg.func('size_t CGImageGetBitsPerPixel(void *image)')
const imageGetBitmapInfo = cg.func('uint32_t CGImageGetBitmapInfo(void *image)')
const imageGetDataProvider = cg.func('void *CGImageGetDataProvider(void *image)')
const dataProviderCopyData = cg.func('void *CGDataProviderCopyData(void *provider)')
const imageRelease = cg.func('void CGImageRelease(void *image)')
const dataGetBytePtr = cf.func('const void *CFDataGetBytePtr(void *data)')
const dataGetLength = cf.func('long CFDataGetLength(void *data)')
const cfRelease = cf.func('void CFRelease(void *ref)')

// CGBitmapInfo of a macOS display image: 32-bit little-endian words with the
// alpha component first, i.e. B,G,R,A bytes in memory — the layout nut.js
// expects for ColorMode.BGR with four channels.
const BYTE_ORDER_MASK = 0x7000
const BYTE_ORDER_32_LITTLE = 0x2000
const ALPHA_MASK = 0x1f
const ALPHA_PREMULTIPLIED_FIRST = 2
const ALPHA_NONE_SKIP_FIRST = 6

/**
 * Copy capture bytes into a tightly packed BGRA buffer, because nut.js feeds
 * image data to Jimp without honoring a row stride.
 * @param raw - CFData bytes whose rows are padded to bytesPerRow.
 * @param width - image width in pixels.
 * @param height - image height in pixels.
 * @param bytesPerRow - stride of raw in bytes.
 * @param opaqueAlpha - set every alpha byte to 255; needed when the capture
 *   leaves the alpha byte undefined (kCGImageAlphaNoneSkipFirst).
 * @returns tightly packed BGRA bytes, width * 4 per row.
 */
function packRows(raw, width, height, bytesPerRow, opaqueAlpha) {
  const rowBytes = width * 4
  if (bytesPerRow === rowBytes && !opaqueAlpha) return raw
  const packed = Buffer.alloc(rowBytes * height)
  for (let y = 0; y < height; y += 1) {
    raw.copy(packed, y * rowBytes, y * bytesPerRow, y * bytesPerRow + rowBytes)
    if (opaqueAlpha) {
      for (let i = y * rowBytes + 3; i < (y + 1) * rowBytes; i += 4) packed[i] = 255
    }
  }
  return packed
}

/**
 * Capture the main display through CoreGraphics.
 * @returns nut.js Image with tightly packed BGRA pixels and the display's
 *   logical-to-pixel scale, matching the libnut provider's output.
 * @throws when the display cannot be captured or returns an unexpected pixel
 *   format.
 */
async function grabScreen() {
  const display = mainDisplayID()
  const image = displayCreateImage(display)
  if (image === null) throw new Error('CoreGraphics 截屏失败：主显示器可能已休眠或断开')
  try {
    const width = imageGetWidth(image)
    const height = imageGetHeight(image)
    const bytesPerRow = imageGetBytesPerRow(image)
    const bitsPerPixel = imageGetBitsPerPixel(image)
    const bitmapInfo = imageGetBitmapInfo(image)
    const alpha = bitmapInfo & ALPHA_MASK
    if (
      bitsPerPixel !== 32 ||
      (bitmapInfo & BYTE_ORDER_MASK) !== BYTE_ORDER_32_LITTLE ||
      (alpha !== ALPHA_PREMULTIPLIED_FIRST && alpha !== ALPHA_NONE_SKIP_FIRST)
    ) {
      throw new Error(`CoreGraphics 截屏像素格式异常：bitsPerPixel=${bitsPerPixel}，bitmapInfo=0x${bitmapInfo.toString(16)}`)
    }
    const data = dataProviderCopyData(imageGetDataProvider(image))
    if (data === null) throw new Error('CoreGraphics 截屏失败：无法读取位图数据')
    let pixels
    try {
      const length = dataGetLength(data)
      if (length < bytesPerRow * height) throw new Error('CoreGraphics 截屏数据不完整')
      const raw = Buffer.alloc(length)
      memcpy(raw, dataGetBytePtr(data), length)
      pixels = packRows(raw, width, height, bytesPerRow, alpha === ALPHA_NONE_SKIP_FIRST)
    } finally {
      cfRelease(data)
    }
    const bounds = displayBounds(display)
    return new Image(width, height, pixels, 4, 'grabScreenResult', bitsPerPixel, width * 4, ColorMode.BGR, {
      scaleX: width / bounds.size.width,
      scaleY: height / bounds.size.height,
    })
  } finally {
    imageRelease(image)
  }
}

/**
 * Wrap the registered screen provider so grabScreen uses CoreGraphics while
 * every other operation (size queries, highlight, region capture) stays on
 * the existing provider.
 * @param base - currently registered nut.js screen provider.
 * @returns screen provider with the CoreGraphics grabScreen override.
 */
export function createCoreGraphicsScreenProvider(base) {
  const provider = Object.create(base)
  provider.grabScreen = grabScreen
  return provider
}
