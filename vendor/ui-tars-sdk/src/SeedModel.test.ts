/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, expect, it } from 'vitest';

import {
  parseSeedActions,
  stripSeedThink,
  SEED_THINK_TOKEN,
} from './SeedModel.ts';

const P_CLOSE = '</' + 'parameter>';
const call = (body: string) => `<seed:tool_call>${body}<\/seed:tool_call>`;
const fn = (name: string, params: string) =>
  `<function name="${name}">${params}<\/function>`;
const param = (name: string, value: string) =>
  '<' + 'parameter name="' + name + '" string="true">' + value + P_CLOSE;

describe('stripSeedThink', () => {
  it('removes the sentinel reasoning block and keeps the answer', () => {
    const xml = call(fn('wait', ''));
    const raw = `<${SEED_THINK_TOKEN}> 先观察屏幕 </${SEED_THINK_TOKEN}>\n${xml}`;
    expect(stripSeedThink(raw)).toBe(xml);
  });

  it('returns plain text unchanged apart from trimming', () => {
    expect(stripSeedThink('  任务完成  ')).toBe('任务完成');
  });
});

describe('parseSeedActions', () => {
  it('normalizes a 0-1000 click point to a 0-1 box', () => {
    const prediction = call(fn('click', param('point', '<point>900 11</point>')));
    expect(parseSeedActions(prediction)).toEqual([
      {
        action_type: 'click',
        action_inputs: { start_box: '[0.9,0.011,0.9,0.011]' },
        thought: '',
        reflection: null,
      },
    ]);
  });

  it('maps drag start and end points', () => {
    const prediction = call(
      fn(
        'drag',
        param('start_point', '<point>100 200</point>') +
          param('end_point', '<point>300 400</point>'),
      ),
    );
    expect(parseSeedActions(prediction)).toEqual([
      {
        action_type: 'drag',
        action_inputs: {
          start_box: '[0.1,0.2,0.1,0.2]',
          end_box: '[0.3,0.4,0.3,0.4]',
        },
        thought: '',
        reflection: null,
      },
    ]);
  });

  it('keeps the trailing newline of typed content and trims key/direction', () => {
    const prediction =
      call(fn('type', param('content', 'hello\\n'))) +
      call(fn('hotkey', param('key', ' cmd c '))) +
      call(fn('scroll', param('direction', ' down ') + param('point', '<point>500 500</point>')));
    expect(parseSeedActions(prediction)).toEqual([
      {
        action_type: 'type',
        action_inputs: { content: 'hello\\n' },
        thought: '',
        reflection: null,
      },
      {
        action_type: 'hotkey',
        action_inputs: { key: 'cmd c' },
        thought: '',
        reflection: null,
      },
      {
        action_type: 'scroll',
        action_inputs: { direction: 'down', start_box: '[0.5,0.5,0.5,0.5]' },
        thought: '',
        reflection: null,
      },
    ]);
  });

  it('parses multiple functions inside one tool_call block', () => {
    const prediction = call(
      fn('click', param('point', '<point>10 20</point>')) +
        fn('wait', ''),
    );
    expect(parseSeedActions(prediction).map((a) => a.action_type)).toEqual([
      'click',
      'wait',
    ]);
  });

  it('returns no actions for a plain-text final answer', () => {
    expect(parseSeedActions('任务已完成')).toEqual([]);
  });
});