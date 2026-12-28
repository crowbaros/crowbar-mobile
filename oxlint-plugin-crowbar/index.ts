import { definePlugin } from "@oxlint/plugins";

import layerImports from "./rules/layer-imports.ts";
import noAmbiguousDetailNavigation from "./rules/no-ambiguous-detail-navigation.ts";
import noFeatureDeviceBranching from "./rules/no-feature-device-branching.ts";
import noHermesUnsupportedApis from "./rules/no-hermes-unsupported-apis.ts";
import noLowValueComments from "./rules/no-low-value-comments.ts";
import noManualMemo from "./rules/no-manual-memo.ts";
import noPollingLoopInTests from "./rules/no-polling-loop-in-tests.ts";
import noPreviewInProduction from "./rules/no-preview-in-production.ts";
import noPrimitiveRestyle from "./rules/no-primitive-restyle.ts";
import noRawColors from "./rules/no-raw-colors.ts";
import noRawUiPrimitives from "./rules/no-raw-ui-primitives.ts";
import noRealTimeWaitInTests from "./rules/no-real-time-wait-in-tests.ts";
import noSecretPersistence from "./rules/no-secret-persistence.ts";
import noTestTimeoutOrUnreasonedSkip from "./rules/no-test-timeout-or-unreasoned-skip.ts";
import noUnreasonedStateSync from "./rules/no-unreasoned-state-sync.ts";
import noWallClockInTests from "./rules/no-wall-clock-in-tests.ts";
import requireSuppressionReason from "./rules/require-suppression-reason.ts";

export default definePlugin({
  meta: {
    name: "crowbar",
  },
  rules: {
    "layer-imports": layerImports,
    "no-ambiguous-detail-navigation": noAmbiguousDetailNavigation,
    "no-feature-device-branching": noFeatureDeviceBranching,
    "no-hermes-unsupported-apis": noHermesUnsupportedApis,
    "no-low-value-comments": noLowValueComments,
    "no-manual-memo": noManualMemo,
    "no-polling-loop-in-tests": noPollingLoopInTests,
    "no-preview-in-production": noPreviewInProduction,
    "no-primitive-restyle": noPrimitiveRestyle,
    "no-raw-colors": noRawColors,
    "no-raw-ui-primitives": noRawUiPrimitives,
    "no-real-time-wait-in-tests": noRealTimeWaitInTests,
    "no-secret-persistence": noSecretPersistence,
    "no-test-timeout-or-unreasoned-skip": noTestTimeoutOrUnreasonedSkip,
    "no-unreasoned-state-sync": noUnreasonedStateSync,
    "no-wall-clock-in-tests": noWallClockInTests,
    "require-suppression-reason": requireSuppressionReason,
  },
});
