// SPDX-License-Identifier: MIT
import {randomUUID} from 'node:crypto';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (status,message,type = 'invalid_request_error') => Object.assign(new Error(message),{status,type});

// The model is asked for a bare JSON object, but long tool turns often wrap it
// in a Markdown fence or in explanation text. The recovery scan is bounded so a
// malformed huge reply cannot make parsing quadratic.
const MAX_TOLERANCE_SCAN = 4*1024*1024;
const MAX_MARKER_OCCURRENCES = 64;

function objectEnd(text,start){
  let depth = 0, quoted = false, escaped = false;
  for(let index=start;index<text.length;index++){
    const value = text[index];
    if(quoted){
      if(escaped) escaped = false;
      else if(value === '\\') escaped = true;
      else if(value === '"') quoted = false;
      continue;
    }
    if(value === '"') quoted = true;
    else if(value === '{') depth++;
    else if(value === '}' && --depth === 0) return index;
  }
  return -1;
}

// markerObject returns the last valid JSON object carrying the per-turn marker.
// Returning the last one ignores an echoed example that precedes the real call.
function markerObject(content,marker){
  try {
    const value = JSON.parse(content.trim());
    if(object(value) && marker in value) return value;
  } catch {}
  if(content.length > MAX_TOLERANCE_SCAN) return undefined;
  const found = [];
  const add = text => {
    try {
      const value = JSON.parse(text);
      if(object(value) && marker in value) found.push(value);
    } catch {}
  };
  for(const match of content.matchAll(/```[^\n`]*\n?([\s\S]*?)```/g)) add(match[1].trim());
  let at = content.indexOf(marker), occurrences = 0;
  while(at >= 0 && occurrences++ < MAX_MARKER_OCCURRENCES){
    for(let start = content.lastIndexOf('{',at);start >= 0;start = start > 0 ? content.lastIndexOf('{',start-1) : -1){
      const end = objectEnd(content,start);
      if(end > at){
        const before = found.length;
        add(content.slice(start,end+1));
        if(found.length > before) break;
      }
      if(start === 0) break;
    }
    at = content.indexOf(marker,at+1);
  }
  return found.at(-1);
}

export function parseToolOptions(value) {
  if (value.functions !== undefined || value.function_call !== undefined)
    throw fail(400,'请使用 tools 和 tool_choice 声明客户端函数。');
  const tools = value.tools ?? [];
  if (!Array.isArray(tools)) throw fail(400,'tools 须为数组。');
  const names = new Set();
  for (const tool of tools) {
    const definition = tool?.function;
    if (tool?.type !== 'function' || !object(definition) ||
        typeof definition.name !== 'string' || !definition.name.trim() || names.has(definition.name))
      throw fail(400,'工具须为名称唯一的 function。');
    if (definition.parameters !== undefined && !object(definition.parameters))
      throw fail(400,'工具 parameters 须为 JSON Schema 对象。');
    if (definition.strict === true)
      throw fail(400,'工具严格约束解码尚未接入，请使用 strict=false。','unsupported_parameter');
    names.add(definition.name);
  }
  const choice = value.tool_choice ?? (tools.length ? 'auto' : 'none');
  if (!['auto','none','required'].includes(choice) &&
      !(object(choice) && choice.type === 'function' && names.has(choice.function?.name)))
    throw fail(400,'tool_choice 须为 auto、none、required 或已声明的函数。');
  if (choice === 'required' && !tools.length) throw fail(400,'required 需要至少一个工具。');
  if (value.parallel_tool_calls !== undefined && typeof value.parallel_tool_calls !== 'boolean')
    throw fail(400,'parallel_tool_calls 须为布尔值。');
  if (value.tools === undefined && value.tool_choice === undefined && value.parallel_tool_calls === undefined) return {};
  return {tools,tool_choice:choice,parallel_tool_calls:value.parallel_tool_calls !== false};
}

export const MAX_PROMPT_CHARS = (() => {
  const value = Number(process.env.DOUBAO_WORK_MAX_CHARS);
  return Number.isSafeInteger(value) && value >= 4096 && value <= 4*1024*1024 ? value : 262144;
})();
const TRIM_NOTE = 'Earlier conversation turns were omitted or truncated to fit the upstream 262144-character input limit.';

function grouped(messages) {
  const head = [], turns = [];
  let index = 0;
  while (index < messages.length && ['system','developer'].includes(messages[index].role))
    head.push(messages[index++]);
  for (; index < messages.length; index++) {
    const message = messages[index];
    if (message.role === 'user' || !turns.length) turns.push([message]);
    else turns.at(-1).push(message);
  }
  return {head, turns};
}

// The upstream rejects any full projection over 262144 UTF-16 code units with
// 710020202 (common invalid param). Keep the newest complete turns and shrink
// oversized tool outputs rather than sending a request that cannot succeed.
function fitPrompt(messages, measure, budget) {
  const {head, turns} = grouped(messages);
  const build = count => [...head, ...turns.slice(turns.length - count).flat()];
  let candidate = build(turns.length);
  if (measure(candidate) <= budget) return {messages: candidate, trimmed: false};
  if (!turns.length) return {messages: candidate, trimmed: true};
  let low = 1, high = turns.length, best = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (measure(build(middle)) <= budget) { best = middle; high = middle - 1; }
    else low = middle + 1;
  }
  candidate = best ? build(best) : [...head, ...(turns.at(-1) || [])];
  let size = measure(candidate);
  while (size > budget) {
    let index = -1, largest = 0;
    for (const [position, message] of candidate.entries()) {
      const length = typeof message.content === 'string' ? message.content.length : 0;
      if (length > largest && message.role !== 'system' && message.role !== 'developer') {
        index = position; largest = length;
      }
    }
    for (const [position, message] of candidate.entries()) {
      if (index >= 0) break;
      const length = typeof message.content === 'string' ? message.content.length : 0;
      if (length > largest) { index = position; largest = length; }
    }
    if (index < 0) break;
    const keep = Math.max(0, largest - (size - budget + 64));
    candidate = candidate.map((message, position) => position === index
      ? {...message, content: message.content.slice(0,keep) + `\n[truncated ${largest-keep} characters]`}
      : message);
    size = measure(candidate);
  }
  if (size > budget)
    throw fail(413, `完整提示超过豆包接口 ${MAX_PROMPT_CHARS} 字符上限，且无法安全裁剪。`, 'context_too_large');
  return {messages: candidate, trimmed: true};
}

export function createToolTurn(body) {
  const selected = object(body.tool_choice) ? body.tool_choice.function.name : undefined;
  const tools = body.tool_choice === 'none' ? [] : (body.tools || []).filter(tool => !selected || tool.function.name === selected);
  const budget = MAX_PROMPT_CHARS - TRIM_NOTE.length - 1;
  if (!tools.length) {
    const measure = messages => (messages.length === 1 && messages[0].role === 'user'
      ? messages[0].content : JSON.stringify(messages)).length;
    const fitted = fitPrompt(body.messages, measure, budget);
    let prompt = fitted.messages.length === 1 && fitted.messages[0].role === 'user'
      ? fitted.messages[0].content : JSON.stringify(fitted.messages);
    if (fitted.trimmed) prompt = TRIM_NOTE + '\n' + prompt;
    return {prompt,active:false,trimmed:fitted.trimmed};
  }
  const forced = body.tool_choice === 'required' || selected !== undefined;
  const parallel = body.parallel_tool_calls !== false;
  const marker = 'magpie_calls_'+randomUUID().replaceAll('-','');
  const names = new Set(tools.map(tool => tool.function.name));
  const example = {[marker]:[{name:tools[0].function.name,arguments:{}}]};
  const lines = [
    'You are replying to a client that executes its own function tools.',
    'The JSON below contains tool definitions and the complete conversation with role labels, call IDs and tool results.',
    'Follow the system and developer instructions in that conversation.',
    'Request a tool by returning only a JSON object in this shape. Put the actual argument object in arguments.',
    JSON.stringify(example),
    'Use an allowed function name and follow its parameter schema. Return the object without markdown fences or surrounding text.',
    'The client will execute requested tools and provide results in a subsequent message. Use those results to continue the conversation.',
    forced ? 'A tool call is required in this turn.' : 'You may answer in ordinary text when no tool is needed.',
    parallel ? 'You may request multiple independent calls in the array.' : 'Return at most one call in the array.',
  ];
  const instruction = lines.join('\n');
  const measure = messages => instruction.length + 1 + JSON.stringify({tools,messages}).length;
  const fitted = fitPrompt(body.messages, measure, budget);
  const prompt = (fitted.trimmed ? lines.concat(TRIM_NOTE).join('\n') : instruction)
    + '\n' + JSON.stringify({tools,messages:fitted.messages});

  function parse(content) {
    const value = markerObject(content,marker);
    const calls = value?.[marker];
    if (calls === undefined) {
      if (content.includes(marker) || forced) throw fail(502,'模型未返回完整且符合工具选择要求的调用。','invalid_tool_call');
      return {content};
    }
    if (!Array.isArray(calls) || !calls.length || !parallel && calls.length > 1)
      throw fail(502,'模型返回的工具调用数量或格式有误。','invalid_tool_call');
    const tool_calls = calls.map((call,index) => {
      if (!names.has(call?.name) || !object(call.arguments))
        throw fail(502,'模型返回了未声明的工具或无效参数。','invalid_tool_call');
      return {index,id:'call_'+randomUUID().replaceAll('-',''),type:'function',
        function:{name:call.name,arguments:JSON.stringify(call.arguments)}};
    });
    return {tool_calls};
  }

  return {active:true,prompt,trimmed:fitted.trimmed,parse};
}

export async function* toolDeltas(deltas,turn) {
  let text = '', size = 0;
  for await (const delta of deltas) {
    if (delta.usage) yield {usage:delta.usage};
    if (delta.reasoning_content) yield {reasoning_content:delta.reasoning_content};
    if (delta.content) {
      size += delta.content.length;
      if (size > 16*1024*1024) throw fail(502,'工具响应超过网关大小限制。','upstream_error');
      text += delta.content;
    }
  }
  yield turn.parse(text);
}
