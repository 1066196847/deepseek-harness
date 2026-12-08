/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 */
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  Operator,
  useContext,
  parseBoxToScreenCoords,
  StatusEnum,
  type ScreenshotOutput,
  type ExecuteParams,
  type ExecuteOutput,
} from '@deepseek-ai/ui-tars-sdk/core';
import { Jimp } from 'jimp';
import {
  screen,
  Button,
  Key,
  Point,
  keyboard,
  mouse,
  sleep,
  straightTo,
  clipboard,
} from '@computer-use/nut-js';

const moveStraightTo = async (startX: number | null, startY: number | null) => {
  if (startX === null || startY === null) {
    return;
  }
  await mouse.move(straightTo(new Point(startX, startY)));
};

/** Action types whose target point is annotated on the cached screenshot. */
const ANNOTATED_ACTION_TYPES = new Set([
  'mouse_move',
  'hover',
  'click',
  'left_click',
  'left_single',
  'left_double',
  'double_click',
  'right_click',
  'right_single',
  'middle_click',
  'scroll',
]);

/** 5x7 bitmap glyphs covering the annotation labels: action names, X/Y, digits. */
const ANNOTATION_FONT: Record<string, string[]> = {
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  _: ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '=': ['00000', '00000', '11111', '00000', '11111', '00000', '00000'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
};

/** The pixel surface the annotation helpers write into. */
type AnnotationImage = {
  width: number;
  height: number;
  bitmap: { data: Buffer };
};

/** Write a solid rectangle, clipping pixels outside the image. */
const fillRect = (
  image: AnnotationImage,
  left: number,
  top: number,
  width: number,
  height: number,
  rgb: [number, number, number],
) => {
  for (let y = Math.max(0, top); y < Math.min(image.height, top + height); y++) {
    for (let x = Math.max(0, left); x < Math.min(image.width, left + width); x++) {
      const idx = (y * image.width + x) * 4;
      image.bitmap.data[idx] = rgb[0];
      image.bitmap.data[idx + 1] = rgb[1];
      image.bitmap.data[idx + 2] = rgb[2];
      image.bitmap.data[idx + 3] = 255;
    }
  }
};

/** Draw text with the bitmap font: black shadow pass, then colored foreground (red by default). */
const drawText = (
  image: AnnotationImage,
  text: string,
  left: number,
  top: number,
  scale: number,
  rgb: [number, number, number] = [255, 32, 32],
) => {
  for (const pass of [
    { dx: scale, dy: scale, rgb: [0, 0, 0] as [number, number, number] },
    { dx: 0, dy: 0, rgb },
  ]) {
    let cursorX = left + pass.dx;
    for (const ch of text) {
      const glyph = ANNOTATION_FONT[ch];
      if (glyph) {
        for (let row = 0; row < 7; row++) {
          for (let col = 0; col < 5; col++) {
            if (glyph[row][col] === '1') {
              fillRect(
                image,
                cursorX + col * scale,
                top + pass.dy + row * scale,
                scale,
                scale,
                pass.rgb,
              );
            }
          }
        }
      }
      cursorX += 6 * scale;
    }
  }
};

/**
 * Annotate the screenshot behind a coordinate-bearing action and save it for inspection:
 * a red crosshair at the target, `X=`/`Y=` labels beside it, and the action name
 * in larger text directly above. Debug aid only; failures are logged, never thrown.
 * @param params - action name, base64 PNG of the latest screenshot (logical pixels), target coordinates in the same space, and the agent logger.
 * @returns the saved PNG path, or undefined when coordinates are missing or annotation fails.
 */
export const saveAnnotatedActionScreenshot = async (params: {
  actionType: string;
  screenshotBase64: string;
  x: number | null;
  y: number | null;
  logger: Pick<Console, 'info' | 'error'>;
}): Promise<string | undefined> => {
  const { actionType, screenshotBase64, logger } = params;
  if (params.x === null || params.y === null) {
    return undefined;
  }
  // 模型换算出的坐标常带小数；bitmap 下标必须是整数，否则写入被静默丢弃。
  const x = Math.round(params.x);
  const y = Math.round(params.y);
  const annotateStart = Date.now();
  try {
    const image = await Jimp.fromBuffer(Buffer.from(screenshotBase64, 'base64'));
    // 下面3行的作用是：在目标点 (x, y) 画一个红色 十字准星，线宽为 3
    const red: [number, number, number] = [255, 32, 32];
    fillRect(image, x - 24, y - 1, 49, 3, red);
    fillRect(image, x - 1, y - 24, 3, 49, red);
    // 下面2行的作用是：在目标点 (x, y) 画一个红色的 `X=`/`Y=` 标签
    const labelWidth = 7 * 6 * 2;
    const labelLeft =
      x + 30 + labelWidth > image.width ? Math.max(0, x - 30 - labelWidth) : x + 30;
    const labelsTop =
      y + 42 > image.height ? Math.max(0, y - 42) : y + 8;
    drawText(image, `X=${x}`, labelLeft, labelsTop, 2);
    drawText(image, `Y=${y}`, labelLeft, labelsTop + 18, 2);
    // 这段是 大标题（动作名）的字号、宽度与定位计算，最后绘制 ——就是样例图里点正上方那个大号红字`MOUSE_MOVE` /`HOVER`
    const title = actionType.toUpperCase();
    const titleScale = 4;
    const titleWidth = title.length * 6 * titleScale;
    const titleLeft = Math.max(0, Math.min(x - titleWidth / 2, image.width - titleWidth));
    const titleTop = Math.max(
      0,
      Math.min(y - 32 - 7 * titleScale, labelsTop - 7 * titleScale - 2),
    );
    drawText(image, title, titleLeft, titleTop, titleScale);
    const dir = path.join(
      process.env.DSH_HOME ?? os.tmpdir(),
      'logs',
      'gui-agent-actions',
    );
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${actionType}-${Date.now()}.png`);
    await writeFile(file, await image.getBuffer('image/png'));
    logger.info(`[NutjsOperator] annotated screenshot saved: ${file}`);
    logger.info(
      '[NutjsOperator] annotate screenshot took',
      Date.now() - annotateStart,
      'ms',
    );
    return file;
  } catch (error) {
    logger.error('[NutjsOperator] annotate screenshot failed', error);
    return undefined;
  }
};

/**
 * Annotate a drag action on the cached screenshot: an orange path line, a red
 * crosshair with `X=`/`Y=` labels and the action title at the start point, and a
 * green crosshair with labels and `END` at the end point. Debug aid only;
 * failures are logged, never thrown.
 * @param params - action name, base64 PNG of the latest screenshot (logical pixels), start/end coordinates in the same space, and the agent logger.
 * @returns the saved PNG path, or undefined when annotation fails.
 */
export const saveAnnotatedDragScreenshot = async (params: {
  actionType: string;
  screenshotBase64: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  logger: Pick<Console, 'info' | 'error'>;
}): Promise<string | undefined> => {
  const { actionType, screenshotBase64, logger } = params;
  // 模型换算出的坐标常带小数；bitmap 下标必须是整数，否则写入被静默丢弃。
  const startX = Math.round(params.startX);
  const startY = Math.round(params.startY);
  const endX = Math.round(params.endX);
  const endY = Math.round(params.endY);
  const annotateStart = Date.now();
  try {
    const image = await Jimp.fromBuffer(Buffer.from(screenshotBase64, 'base64'));
    const red: [number, number, number] = [255, 32, 32];
    const green: [number, number, number] = [32, 200, 64];
    const orange: [number, number, number] = [255, 165, 0];
    // 拖拽路径：沿起点→终点按像素步进画 3px 宽的橙色线
    const steps = Math.max(Math.abs(endX - startX), Math.abs(endY - startY));
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      fillRect(
        image,
        Math.round(startX + (endX - startX) * t) - 1,
        Math.round(startY + (endY - startY) * t) - 1,
        3,
        3,
        orange,
      );
    }
    // 单点标注：十字准星 + X/Y 标签 + 大标题，布局与 saveAnnotatedActionScreenshot 相同
    const markPoint = (
      x: number,
      y: number,
      rgb: [number, number, number],
      title: string,
    ) => {
      fillRect(image, x - 24, y - 1, 49, 3, rgb);
      fillRect(image, x - 1, y - 24, 3, 49, rgb);
      const labelWidth = 7 * 6 * 2;
      const labelLeft =
        x + 30 + labelWidth > image.width ? Math.max(0, x - 30 - labelWidth) : x + 30;
      const labelsTop = y + 42 > image.height ? Math.max(0, y - 42) : y + 8;
      drawText(image, `X=${x}`, labelLeft, labelsTop, 2, rgb);
      drawText(image, `Y=${y}`, labelLeft, labelsTop + 18, 2, rgb);
      const titleScale = 4;
      const titleWidth = title.length * 6 * titleScale;
      const titleLeft = Math.max(0, Math.min(x - titleWidth / 2, image.width - titleWidth));
      const titleTop = Math.max(
        0,
        Math.min(y - 32 - 7 * titleScale, labelsTop - 7 * titleScale - 2),
      );
      drawText(image, title, titleLeft, titleTop, titleScale, rgb);
    };
    markPoint(startX, startY, red, actionType.toUpperCase());
    markPoint(endX, endY, green, 'END');
    const dir = path.join(
      process.env.DSH_HOME ?? os.tmpdir(),
      'logs',
      'gui-agent-actions',
    );
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${actionType}-${Date.now()}.png`);
    await writeFile(file, await image.getBuffer('image/png'));
    logger.info(`[NutjsOperator] annotated drag screenshot saved: ${file}`);
    logger.info(
      '[NutjsOperator] annotate drag screenshot took',
      Date.now() - annotateStart,
      'ms',
    );
    return file;
  } catch (error) {
    logger.error('[NutjsOperator] annotate drag screenshot failed', error);
    return undefined;
  }
};
export class NutJSOperator extends Operator {
  /** Base64 PNG of the most recent screenshot(), in logical pixels. */
  private lastScreenshotBase64: string | undefined;

  static MANUAL = {
    ACTION_SPACES: [
      `click(start_box='[x1, y1, x2, y2]')`,
      `left_double(start_box='[x1, y1, x2, y2]')`,
      `right_single(start_box='[x1, y1, x2, y2]')`,
      `drag(start_box='[x1, y1, x2, y2]', end_box='[x3, y3, x4, y4]')`,
      `hotkey(key='')`,
      `type(content='') #如果要提交输入，请在 \`content\` 末尾使用 "\\n"。`,
      `scroll(start_box='[x1, y1, x2, y2]', direction='down or up or right or left')`,
      `wait() #等待 5 秒并截图以检查是否有变化。`,
      `finished()`,
      `call_user() # 当任务无法解决或需要用户帮助时，提交任务并呼叫用户。`,
    ],
  };

  // 截屏
  // @returns 截屏结果，是逻辑尺寸的图像 （1512×982），不是物理尺寸
  public async screenshot(): Promise<ScreenshotOutput> {
    const { logger } = useContext();
    const grabStart = Date.now();
    // 真正截屏。nut-js 每次动态查 providerRegistry，所以在 macOS 上实际走的是我们注册的 CoreGraphics provider（只截主显示器），返回原始`Image` （BGRA、物理像素、带行对齐 padding）
    const grabImage = await screen.grab();
    // 把 BGR 通道序转成 RGB，得到`screenWithScale` 。注释说明：此时宽高是物理像素 = 逻辑尺寸 × Retina 缩放
    const screenWithScale = await grabImage.toRGB(); // widthScale = screenWidth * scaleX
    // 打印物理尺寸、通道数、像素数据字节数、抓屏+转色耗时。你的机器上会看到`3024x1964, 通道数 4, 像素数据 23732352 字节` （3024×1964×4）
    logger.info(
      `[NutjsOperator] 截屏完成: 物理尺寸 ${screenWithScale.width}x${screenWithScale.height}, 通道数 ${screenWithScale.channels}, 像素数据 ${screenWithScale.data.length} 字节, 耗时 ${Date.now() - grabStart}ms`,
    );
    //取值为2，MacBook 是 Retina 2x 屏：1 个逻辑点对应 2×2 个物理像素。
    const scaleFactor = screenWithScale.pixelDensity.scaleX;

    logger.info(
      '[NutjsOperator]',
      'scaleX',
      screenWithScale.pixelDensity.scaleX,
      'scaleY',
      screenWithScale.pixelDensity.scaleY,
    );

    const screenWithScaleImage = await Jimp.fromBitmap({
      width: screenWithScale.width,
      height: screenWithScale.height,
      data: Buffer.from(screenWithScale.data),
    });
    logger.info(
      `[NutjsOperator] 转换完成: 物理尺寸 ${screenWithScale.width}x${screenWithScale.height}, 通道数 ${screenWithScale.channels}, 像素数据 ${screenWithScale.data.length} 字节`,
    );

    // width height=1512×982
    const width = screenWithScale.width / screenWithScale.pixelDensity.scaleX;
    const height = screenWithScale.height / screenWithScale.pixelDensity.scaleY;
    logger.info(
      `[NutjsOperator] 缩放完成: 逻辑尺寸 ${width}x${height}, scaleFactor: ${scaleFactor}`,
    );

    const encodeStart = Date.now();
    const physicalScreenImage = await screenWithScaleImage
      .resize({
        w: width,
        h: height,
      })
      .getBuffer('image/png'); // Use png format to avoid compression
    logger.info(
      `[NutjsOperator] PNG 编码完成: ${physicalScreenImage.length} 字节, 耗时 ${Date.now() - encodeStart}ms`,
    );

    const output = {
      base64: physicalScreenImage.toString('base64'),
      scaleFactor,
    };
    this.lastScreenshotBase64 = output.base64;

    logger?.info(
      `[NutjsOperator] screenshot: ${width}x${height}, scaleFactor: ${scaleFactor}, base64 ${output.base64.length} 字符, 总耗时 ${Date.now() - grabStart}ms`,
    );
    return output;
  }

  async execute(params: ExecuteParams): Promise<ExecuteOutput> {
    const { logger } = useContext();
    const { parsedPrediction, screenWidth, screenHeight, scaleFactor } = params;

    const { action_type, action_inputs } = parsedPrediction;
    const startBoxStr = action_inputs?.start_box || '';

    logger.info('[NutjsOperator] execute', scaleFactor);
    const { x: startX, y: startY } = parseBoxToScreenCoords({
      boxStr: startBoxStr,
      screenWidth,
      screenHeight,
    });

    logger.info(`[NutjsOperator Position]: (${startX}, ${startY})`);

    // 仅移动/点击/滚动类动作统一标注：在缓存截图上标出目标点并保存（调试辅助，失败不影响动作）
    if (
      this.lastScreenshotBase64 &&
      ANNOTATED_ACTION_TYPES.has(action_type) &&
      startX !== null &&
      startY !== null
    ) {
      await saveAnnotatedActionScreenshot({
        actionType: action_type,
        screenshotBase64: this.lastScreenshotBase64,
        x: startX,
        y: startY,
        logger,
      });
    }

    // execute configs
    mouse.config.mouseSpeed = 3600;

    // if (startBoxStr) {
    //   const region = await nutScreen.highlight(
    //     new Region(startX, startY, 100, 100),
    //   );
    //   logger.info('[execute] [Region]', region);
    // }

    const getHotkeys = (keyStr: string | undefined): Key[] => {
      if (keyStr) {
        const platformCommandKey =
          process.platform === 'darwin' ? Key.LeftCmd : Key.LeftWin;
        const platformCtrlKey =
          process.platform === 'darwin' ? Key.LeftCmd : Key.LeftControl;
        const keyMap = {
          return: Key.Enter,
          ctrl: platformCtrlKey,
          shift: Key.LeftShift,
          alt: Key.LeftAlt,
          'page down': Key.PageDown,
          'page up': Key.PageUp,
          meta: platformCommandKey,
          win: platformCommandKey,
          command: platformCommandKey,
          cmd: platformCommandKey,
          ',': Key.Comma,
          arrowup: Key.Up,
          arrowdown: Key.Down,
          arrowleft: Key.Left,
          arrowright: Key.Right,
        } as const;

        const lowercaseKeyMap = Object.fromEntries(
          Object.entries(Key).map(([k, v]) => [k.toLowerCase(), v]),
        ) as {
          [K in keyof typeof Key as Lowercase<K>]: (typeof Key)[K];
        };

        const keys = keyStr
          .split(/[\s+]/)
          .map((k) => k.toLowerCase())
          .map(
            (k) =>
              keyMap[k as keyof typeof keyMap] ??
              lowercaseKeyMap[k as Lowercase<keyof typeof Key>],
          )
          .filter(Boolean);
        logger.info('[NutjsOperator] hotkey: ', keys);
        return keys;
      } else {
        logger.error(
          '[NutjsOperator] hotkey error: ',
          `${keyStr} is not a valid key`,
        );
        return [];
      }
    };

    switch (action_type) {
      case 'wait':
        logger.info('[NutjsOperator] wait', action_inputs);
        await sleep(5000);
        break;

      case 'mouse_move':
      case 'hover':
        logger.info('[NutjsOperator] mouse_move');
        await moveStraightTo(startX, startY);
        break;

      case 'click':
      case 'left_click':
      case 'left_single':
        logger.info('[NutjsOperator] left_click');
        await moveStraightTo(startX, startY);
        await sleep(100);
        await mouse.click(Button.LEFT);
        break;

      case 'left_double':
      case 'double_click':
        logger.info(`[NutjsOperator] ${action_type}(${startX}, ${startY})`);
        await moveStraightTo(startX, startY);
        await sleep(100);
        await mouse.doubleClick(Button.LEFT);
        break;

      case 'right_click':
      case 'right_single':
        logger.info('[NutjsOperator] right_click');
        await moveStraightTo(startX, startY);
        await sleep(100);
        await mouse.click(Button.RIGHT);
        break;

      case 'middle_click':
        logger.info('[NutjsOperator] middle_click');
        await moveStraightTo(startX, startY);
        await mouse.click(Button.MIDDLE);
        break;

      case 'left_click_drag':
      case 'drag':
      case 'select': {
        // end_box
        if (action_inputs?.end_box) {
          const { x: endX, y: endY } = parseBoxToScreenCoords({
            boxStr: action_inputs.end_box,
            screenWidth,
            screenHeight,
          });

          if (startX && startY && endX && endY) {
            logger.info(
              `[NutjsOperator] drag coordinates: startX=${startX}, startY=${startY}, endX=${endX}, endY=${endY}`,
            );
            if (this.lastScreenshotBase64) {
              await saveAnnotatedDragScreenshot({
                actionType: action_type,
                screenshotBase64: this.lastScreenshotBase64,
                startX,
                startY,
                endX,
                endY,
                logger,
              });
            }
            // 先移动鼠标到 startX, startY 位置
            await moveStraightTo(startX, startY);
            await sleep(100);
            await mouse.drag(straightTo(new Point(endX, endY)));
          }
        }
        break;
      }

      case 'type': {
        const content = action_inputs.content?.trim();
        logger.info('[NutjsOperator] type', content);
        if (content) {
          const stripContent = content.replace(/\\n$/, '').replace(/\n$/, '');
          keyboard.config.autoDelayMs = 0;
          if (process.platform === 'win32') {
            const originalClipboard = await clipboard.getContent();
            await clipboard.setContent(stripContent);
            await keyboard.pressKey(Key.LeftControl, Key.V);
            await sleep(50);
            await keyboard.releaseKey(Key.LeftControl, Key.V);
            await sleep(50);
            await clipboard.setContent(originalClipboard);
          } else {
            await keyboard.type(stripContent);
          }

          if (content.endsWith('\n') || content.endsWith('\\n')) {
            await keyboard.pressKey(Key.Enter);
            await keyboard.releaseKey(Key.Enter);
          }

          keyboard.config.autoDelayMs = 500;
        }
        break;
      }

      // hotkey   press + release    一次完整快捷键
      // press    只 press 不松       按住修饰键，配合后续动作（如按住 Shift 再点击实现多选）
      // release  只 release         松开之前 press 按住的键
      case 'hotkey': {
        const keyStr = action_inputs?.key || action_inputs?.hotkey;
        logger.info('[NutjsOperator] hotkey', keyStr);
        const keys = getHotkeys(keyStr);
        if (keys.length > 0) {
          await keyboard.pressKey(...keys);
          await keyboard.releaseKey(...keys);
        }
        break;
      }

      case 'press': {
        const keyStr = action_inputs?.key || action_inputs?.hotkey;
        logger.info('[NutjsOperator] press', keyStr);
        const keys = getHotkeys(keyStr);
        if (keys.length > 0) {
          await keyboard.pressKey(...keys);
        }
        break;
      }

      case 'release': {
        const keyStr = action_inputs?.key || action_inputs?.hotkey;
        logger.info('[NutjsOperator] release', keyStr);
        const keys = getHotkeys(keyStr);
        if (keys.length > 0) {
          await keyboard.releaseKey(...keys);
        }
        break;
      }

      case 'scroll': {
        const { direction } = action_inputs;
        logger.info('[NutjsOperator] scroll', direction, startX, startY);
        // if startX and startY is not null, move mouse to startX, startY
        if (startX !== null && startY !== null) {
          await moveStraightTo(startX, startY);
        }

        switch (direction?.toLowerCase()) {
          case 'up':
            await mouse.scrollUp(5 * 100);
            break;
          case 'down':
            await mouse.scrollDown(5 * 100);
            break;
          default:
            console.warn(
              `[NutjsOperator] Unsupported scroll direction: ${direction}`,
            );
        }
        break;
      }

      case 'error_env':
      case 'call_user':
      case 'finished':
      case 'user_stop':
        logger.info(`[NutjsOperator] ${action_type}, return END`);
        return { status: StatusEnum.END };

      default:
        logger.warn(`Unsupported action: ${action_type}`);
    }
  }
}
