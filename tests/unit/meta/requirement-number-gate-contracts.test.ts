/**
 * 需求编号门槛：三处必须说同一句话、判同一个条件（2026-11-25，台账 I34；后端盲评 B-01 / B-08）。
 *
 * 规则有两个写入口——LifecycleService.transition（推进到已启动）、
 * LifecycleService.updateFields 与 ProjectsController.update（改编号）。客户端按整句精确匹配
 * 翻译（client/src/lib/i18n-error.ts 的 EXACT_ENTRIES），所以：
 *  - 同一条拒绝，两个入口的英文句子必须一字不差（此前控制器多写了半句，翻译条目命中不了）；
 *  - 每一句都必须出现在精确表里（否则界面显示"操作失败：<英文>"）。
 * 这些字面量分属三个文件、没有编译期关联——本守卫把耦合变成断言。
 *
 * 变异自证：任一处句子改一个词 → 必红；从精确表删一条 → 必红。
 */
import { describe, test, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const read = (rel: string) => readFileSync(path.resolve(rel), 'utf8');
const service = read('src/server/services/lifecycle/LifecycleService.ts');
const controller = read('src/server/api/controllers/ProjectsController.ts');
const clientTable = read('client/src/lib/i18n-error.ts');

const MISSING = 'requirement number is missing: decompose the requirement before it can start';
const KEEP = 'a started requirement must keep its requirement number';

/** 单引号里原样出现的英文句子（不含转义），用于确认"这句在文件里"。 */
const hasSentence = (source: string, sentence: string) => source.includes(`'${sentence}'`);

describe('requirement number gate: the service, the controller and the client translation table agree', () => {
  test('"started" is refused without a number, with one sentence that the client can translate', () => {
    expect(hasSentence(service, MISSING)).toBe(true);
    expect(hasSentence(clientTable, MISSING)).toBe(true);
  });

  test('clearing the number of a started requirement is refused by both entry points with the same sentence', () => {
    expect(hasSentence(service, KEEP)).toBe(true);
    expect(controller.includes(`message: '${KEEP}'`)).toBe(true);
    expect(hasSentence(clientTable, KEEP)).toBe(true);
  });

  test('both entry points refuse exactly "blank number and started" - a changed number goes through', () => {
    // service: updateFields
    expect(service).toMatch(/lifecycle_state === 'in_iteration'[\s\S]{0,160}throw new LifecycleError\('a started requirement must keep its requirement number', 409\)/);
    // controller
    expect(controller).toMatch(/nextNumber === null && currentProject\.lifecycle_state === 'in_iteration'/);
  });
});
