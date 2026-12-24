// Must be the very first import — see the file for why (ESM import-hoisting
// bug: re-exporting other modules below evaluates them, and the functions
// they define, before any plain statement in this file would otherwise run).
import './src/lib/globalOptions.js';

export {
  signup,
  deleteAccount,
  geoVerify,
  syncAdminClaim,
  checkPurged,
} from './src/auth.js';

export { adminAction } from './src/admin.js';
export { checkAccount } from './src/accountCheck.js';

export {
  createTimetable,
  setPrimaryTimetable,
  renameTimetable,
  deleteTimetable,
  addTimetableEntry,
  removeTimetableEntry,
  addCustomClass,
  updateCustomClass,
  deleteCustomClass,
  searchSharedUsers,
  getSharedGallery,
} from './src/timetable.js';

export { submitCorrection } from './src/corrections.js';
export { submitAppReport, getMyAppReports } from './src/appReport.js';
export { getMyFeedback } from './src/feedback.js';
export { replyFeedbackThread } from './src/feedbackThreads.js';

export {
  pushSubscribe,
  pushUnsubscribe,
  pushPrune,
  adminPushSubscribe,
  adminPushUnsubscribe,
  sendSelfTestPush,
} from './src/push.js';

export { setNextClassAlerts, setTodaySummaryAlert, nextClassNotify } from './src/nextClass.js';
export { capBilling } from './src/ops.js';
export { mobileToday, setMobileSharing, editMobileClass } from './src/mobileToday.js';
export { issueMobileRecovery, recoverMobileAccount, deleteMobileAccount } from './src/mobileRecovery.js';
export { setNativePush, nativeEntryChanged, nativeCustomChanged } from './src/nativePush.js';
export { dailyMaintenance } from './src/daily.js';
