import { defineConfig } from 'vitest/config';
import base from './vitest.config';
import { acceptanceTestFiles } from './blender-gateway-acceptance.mjs';

/** Fixed technical acceptance scope. No live Gateway, Blender installation or paid models. */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    passWithNoTests: false,
    maxWorkers: 4,
    minWorkers: 1,
    retry: 0,
    include: acceptanceTestFiles
  }
});
