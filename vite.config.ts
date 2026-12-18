import { defineConfig } from 'vite';

// 상대 경로로 빌드해 GitHub Pages 하위 경로(/scurvia/)에서도 동작하게 한다.
export default defineConfig({
  base: './',
});
