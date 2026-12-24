import { onSchedule } from 'firebase-functions/v2/scheduler';
import { pushFanoutSecret } from './lib/secrets.js';
import { rolloverSemester } from './semester.js';
import { purgeCorrections } from './feedback.js';
import { purgeFeedbackThreads } from './feedbackThreads.js';
import { purgeAppReports } from './appReport.js';
import { purgeExpiredAccounts } from './auth.js';

// Cloud Scheduler 는 작업 3개까지만 무료라 정리 작업을 하나로 묶는다(다른 하나는 nextClassNotify).
const DAILY = [rolloverSemester, purgeCorrections, purgeFeedbackThreads];
const MONTHLY = [purgeAppReports, purgeExpiredAccounts];

export function jobsFor(now = new Date()) {
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', day: 'numeric' }).format(now);
  return day === '1' ? [...DAILY, ...MONTHLY] : DAILY;
}

// 하나가 실패해도 나머지는 돌리고, 마지막에 실패를 올려 로그에 남긴다.
export async function runAll(jobs) {
  const failed = [];
  for (const job of jobs) {
    try { await job(); } catch (e) {
      console.error('[daily]', job.name, e);
      failed.push(job.name);
    }
  }
  if (failed.length) throw new Error('daily jobs failed: ' + failed.join(', '));
}

export const dailyMaintenance = onSchedule(
  { schedule: '5 0 * * *', timeZone: 'Asia/Seoul', secrets: [pushFanoutSecret], timeoutSeconds: 540 },
  () => runAll(jobsFor()),
);
