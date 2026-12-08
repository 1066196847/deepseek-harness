/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 */
// Local modification (V35): Volcengine Ark Doubao-Seed GUI protocol adapter.
// Seed models write actions into message.content as <seed:tool_call> XML with
// 0-1000 relative coordinates, driven by two system prompts instead of the
// UI-TARS Thought/Action prompt. Official guide:
// https://docs.volcengine.com/docs/ark/gui-task-processing
import OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import {
  type ActionInputs,
  type Conversation,
  type Coords,
  type Message,
  type PredictionParsed,
  MAX_PIXELS_V1_5,
} from '@ui-tars/shared/types';
import { IMAGE_PLACEHOLDER } from '@ui-tars/shared/constants';

import { useContext } from './context/useContext.ts';
import { UITarsModel } from './Model.ts';
import type { InvokeParams, InvokeOutput } from './types.ts';
import { convertToOpenAIMessages, preprocessResizeImage } from './utils.ts';

/** Sentinel tag separating the Seed reasoning block from the answer. */
export const SEED_THINK_TOKEN =
  'think_never_used_51bce0c785ca2f68081bfa7d91973934';

const SEED_TASK_SP =
  'You are provided with a task description, a history of previous actions, and corresponding screenshots. Your goal is to perform the next action to complete the task. Please note that if performing the same action multiple times results in a static screen with no changes, you should attempt a modified or alternative action.';

const SEED_FUNCTIONS = `{"name": "click", "description": "Mouse left single click action.", "parameters": {"type": "object", "properties": {"point": {"type": "string", "description": "Click coordinates. The format is: <point>x y</point>"}}, "required": ["point"]}}
{"name": "drag", "description": "Mouse left button drag action.", "parameters": {"type": "object", "properties": {"start_point": {"type": "string", "description": "Drag start point. The format is: <point>x y</point>"}, "end_point": {"type": "string", "description": "Drag end point. The format is: <point>x y</point>"}}, "required": ["start_point", "end_point"]}}
{"name": "hotkey", "description": "Press hotkey.", "parameters": {"type": "object", "properties": {"key": {"type": "string", "description": "Hotkeys you want to press. Split keys with a space and use lowercase."}}, "required": ["key"]}}
{"name": "left_double", "description": "Mouse left double click action.", "parameters": {"type": "object", "properties": {"point": {"type": "string", "description": "Click coordinates. The format is: <point>x y</point>"}}, "required": ["point"]}}
{"name": "right_single", "description": "Mouse right single click action.", "parameters": {"type": "object", "properties": {"point": {"type": "string", "description": "Click coordinates. The format is: <point>x y</point>"}}, "required": ["point"]}}
{"name": "scroll", "description": "Scroll action.", "parameters": {"type": "object", "properties": {"point": {"type": "string", "description": "Scroll start position. If not specified, default to execute on the current mouse position. The format is: <point>x y</point>"}, "direction": {"type": "string", "description": "Scroll direction.", "enum": ["up", "down", "left", "right"]}}, "required": ["direction", "point"]}}
{"name": "type", "description": "Type content.", "parameters": {"type": "object", "properties": {"content": {"type": "string", "description": "Type content. If you want to submit your input, use \\n at the end of content."}}, "required": ["content"]}}
{"name": "wait", "description": "Wait for a while.", "parameters": {"type": "object", "properties": {"time": {"type": "integer", "description": "Wait time in seconds."}}, "required": []}}`;

const SEED_FUNCTION_SP = `## Function Definition

- You have access to the following functions:

${SEED_FUNCTIONS}

- To call a function, use the following structure without any suffix:

<${SEED_THINK_TOKEN}> reasoning process </${SEED_THINK_TOKEN}>

<seed:tool_call><function name="example_function_name"><parameter name="example_parameter_1" string="false|true">value_1<\/parameter><\/function><\/seed:tool_call>

## Important Notes

- All required parameters must be explicitly provided.

- The string attribute within the parameter tag specifies the type of the parameter value. For instance, if the value is an integer, number, or boolean, set string="false". If the value is a string, set string="true". Example:

<parameter name="parameter1" string="false">1<\/parameter>
`;

/** Seed text parameter names mapped to the operator's action-input keys. */
const SEED_PARAM_TO_INPUT: Record<string, 'key' | 'content' | 'direction'> = {
  key: 'key',
  content: 'content',
  direction: 'direction',
};

const SEED_POINT_PARAMS = new Set(['point', 'start_point', 'end_point']);

/**
 * Convert a Seed `<point>x y</point>` value (0-1000 relative) to the 0-1 box
 * string the nut-js operator's parseBoxToScreenCoords expects.
 * @param value - raw parameter value containing one point tag.
 * @returns `[x,y,x,y]` box string normalized to 0-1.
 */
const seedPointToBox = (value: string): string => {
  const [x, y] = value
    .replace(/<\/?point>/g, '')
    .trim()
    .split(/\s+/)
    .map(Number);
  const nx = x / 1000;
  const ny = y / 1000;
  return `[${nx},${ny},${nx},${ny}]`;
};

/**
 * Remove the Seed reasoning block delimited by the sentinel think token.
 * @param content - raw message.content from the model.
 * @returns the answer text (tool-call XML or final prose), trimmed.
 */
export const stripSeedThink = (content: string): string =>
  content
    .replace(
      new RegExp(`<${SEED_THINK_TOKEN}>[\\s\\S]*?</${SEED_THINK_TOKEN}>`, 'g'),
      '',
    )
    .trim();

/**
 * Parse Seed `<seed:tool_call>` XML into the operator's prediction format.
 * @param prediction - model answer with the reasoning block already removed.
 * @returns one entry per function call, in output order; empty for plain prose.
 */
export const parseSeedActions = (prediction: string): PredictionParsed[] => {
  const actions: PredictionParsed[] = [];
  for (const call of prediction.matchAll(
    /<seed:tool_call>([\s\S]*?)<\/seed:tool_call>/g,
  )) {
    for (const fn of call[1].matchAll(
      /<function name="([^"]+)">([\s\S]*?)<\/function>/g,
    )) {
      const inputs: ActionInputs = {};
      for (const param of fn[2].matchAll(
        /<parameter name="([^"]+)"[^>]*>([\s\S]*?)<\/parameter>/g,
      )) {
        const [, name, value] = param;
        if (SEED_POINT_PARAMS.has(name)) {
          // Upstream brands box strings as `string & Coords`; this parser is
          // the producer of that value, so assert the brand here.
          const box = seedPointToBox(value) as string & Coords;
          if (name === 'end_point') inputs.end_box = box;
          else inputs.start_box = box;
          continue;
        }
        const mapped = SEED_PARAM_TO_INPUT[name];
        if (!mapped) continue;
        // `content` keeps its trailing newline: the operator reads it as Enter.
        inputs[mapped] = mapped === 'content' ? value : value.trim();
      }
      actions.push({
        action_type: fn[1],
        action_inputs: inputs,
        thought: '',
        reflection: null,
      });
    }
  }
  return actions;
};

/**
 * Ark Doubao-Seed GUI model: official Seed protocol (two system prompts,
 * actions as `<seed:tool_call>` XML in message.content, 0-1000 coordinates).
 * A plain-text answer with no tool call ends the task (`finished`).
 */
export class SeedModel extends UITarsModel {
  /** Keep the instruction as a plain user message; the protocol uses system roles. */
  override formatConversations({
    conversations,
  }: {
    historyMessages: Message[];
    conversations: Conversation[];
    systemPrompt: string;
  }): { conversations: Message[]; images: string[] } {
    return {
      conversations: conversations.map((conv) => ({
        from: conv.from,
        value: conv.value,
      })),
      images: conversations
        .filter(
          (conv) => conv.value === IMAGE_PLACEHOLDER && !!conv.screenshotBase64,
        )
        .map((conv) => conv.screenshotBase64!),
    };
  }

  override async invoke(params: InvokeParams): Promise<InvokeOutput> {
    const { conversations, images } = params;
    const { signal } = useContext();
    const {
      baseURL,
      apiKey,
      model,
      max_tokens = 8192,
      temperature = 0,
      top_p = 0.7,
      ...restOptions
    } = this.modelConfig;

    const compressed = await Promise.all(
      images.map((image) => preprocessResizeImage(image, MAX_PIXELS_V1_5)),
    );
    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: SEED_TASK_SP },
      { role: 'system', content: SEED_FUNCTION_SP },
      ...convertToOpenAIMessages({ conversations, images: compressed }),
    ];

    const openai = new OpenAI({ ...restOptions, maxRetries: 0, baseURL, apiKey });
    const startTime = Date.now();
    // Seed writes actions into content; `tools` and `thinking` must not be sent.
    const result = await openai.chat.completions.create(
      { model, messages, stream: false, max_tokens, temperature, top_p },
      { signal, timeout: 120000 },
    );
    const prediction = stripSeedThink(
      result.choices?.[0]?.message?.content ?? '',
    );
    if (!prediction) {
      throw new Error('vlm response error: empty Seed prediction');
    }
    const parsed = parseSeedActions(prediction);
    return {
      prediction,
      parsedPredictions: parsed.length
        ? parsed
        : [
            {
              action_type: 'finished',
              action_inputs: {},
              thought: prediction,
              reflection: null,
            },
          ],
      costTime: Date.now() - startTime,
      costTokens: result.usage?.total_tokens ?? 0,
    };
  }
}
