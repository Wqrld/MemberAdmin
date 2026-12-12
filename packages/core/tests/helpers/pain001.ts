import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { expect } from 'vitest';

/**
 * Validates generated SEPA credit transfer files against the official ISO 20022 pain.001.001.03 XSD
 * (src/finance/xsd, see README there) with xmllint, plus the EPC SEPA Credit Transfer rules the XSD
 * does not express (character set, lengths, constants, sums, identifier shape).
 */
const XSD = new URL('../../src/finance/xsd/pain.001.001.03.xsd', import.meta.url).pathname;
export const hasXmllint = spawnSync('xmllint', ['--version']).status !== null;

export function pain001XsdErrors(xml: string): string | null {
  const dir = mkdtempSync(join(tmpdir(), 'pain001-'));
  try {
    const file = join(dir, 'batch.xml');
    writeFileSync(file, xml);
    const result = spawnSync('xmllint', ['--noout', '--schema', XSD, file], { encoding: 'utf8' });
    return result.status === 0 ? null : result.stderr;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SEPA_CHARS = /^[A-Za-z0-9/\-?:().,'+ ]*$/;
const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  parseTagValue: false,
  isArray: (n) => n === 'PmtInf' || n === 'CdtTrfTxInf',
});

/** EPC rules beyond the XSD. Returns violations (empty = conforming). */
export function epcViolations(xml: string): string[] {
  const out: string[] = [];
  const init = parser.parse(xml).Document.CstmrCdtTrfInitn;
  const text = (label: string, value: unknown, max: number) => {
    const v = String(value);
    if (v.length < 1 || v.length > max) out.push(`${label} length ${v.length} (max ${max})`);
    if (!SEPA_CHARS.test(v)) out.push(`${label} has characters outside the SEPA set: ${v}`);
  };
  const id = (label: string, value: unknown) => {
    text(label, value, 35);
    if (/^\/|\/$|\/\//.test(String(value)))
      out.push(`${label} starts/ends with or contains double '/': ${value}`);
  };
  const cents = (value: string) => Math.round(Number(value) * 100);

  id('MsgId', init.GrpHdr.MsgId);
  text('InitgPty/Nm', init.GrpHdr.InitgPty.Nm, 70);
  const infos = init.PmtInf as Array<Record<string, any>>;
  const e2es = new Set<string>();
  let fileCount = 0;
  let fileSum = 0;
  for (const info of infos) {
    id('PmtInfId', info.PmtInfId);
    if (info.PmtMtd !== 'TRF') out.push('PmtMtd must be TRF');
    if (info.PmtTpInf.SvcLvl.Cd !== 'SEPA') out.push('SvcLvl must be SEPA');
    if (info.ChrgBr !== 'SLEV') out.push('ChrgBr must be SLEV');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(info.ReqdExctnDt)) out.push('ReqdExctnDt must be a date');
    text('Dbtr/Nm', info.Dbtr.Nm, 70);
    const debtorAgent = info.DbtrAgt.FinInstnId;
    if (debtorAgent.BIC === undefined && debtorAgent.Othr?.Id !== 'NOTPROVIDED')
      out.push('DbtrAgt needs BIC or Othr NOTPROVIDED');
    const txs = info.CdtTrfTxInf as Array<Record<string, any>>;
    if (Number(info.NbOfTxs) !== txs.length)
      out.push(`PmtInf NbOfTxs ${info.NbOfTxs} != ${txs.length}`);
    let sum = 0;
    for (const tx of txs) {
      id('EndToEndId', tx.PmtId.EndToEndId);
      if (e2es.has(tx.PmtId.EndToEndId)) out.push(`duplicate EndToEndId ${tx.PmtId.EndToEndId}`);
      e2es.add(tx.PmtId.EndToEndId);
      text('Cdtr/Nm', tx.Cdtr.Nm, 70);
      if (tx.Amt.InstdAmt['@_Ccy'] !== 'EUR') out.push('Ccy must be EUR');
      const amount = tx.Amt.InstdAmt['#text'] as string;
      if (!/^\d{1,9}\.\d{2}$/.test(amount) || cents(amount) < 1) out.push(`amount shape ${amount}`);
      if (tx.RmtInf) text('Ustrd', tx.RmtInf.Ustrd, 140);
      sum += cents(amount);
    }
    if (cents(info.CtrlSum) !== sum) out.push(`PmtInf CtrlSum ${info.CtrlSum} != ${sum / 100}`);
    fileCount += txs.length;
    fileSum += sum;
  }
  if (Number(init.GrpHdr.NbOfTxs) !== fileCount) out.push('GrpHdr NbOfTxs mismatch');
  if (cents(init.GrpHdr.CtrlSum) !== fileSum) out.push('GrpHdr CtrlSum mismatch');
  return out;
}

export function assertValidPain001(xml: string): void {
  expect(pain001XsdErrors(xml)).toBeNull();
  expect(epcViolations(xml)).toEqual([]);
}
