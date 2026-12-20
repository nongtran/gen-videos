import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'py_pipeline/**', 'benchmarks/**', 'output/**'],
  },
});
