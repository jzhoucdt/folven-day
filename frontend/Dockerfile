FROM node:22-alpine AS build
WORKDIR /repo/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY LICENSE THIRD_PARTY_NOTICES.md /repo/
COPY frontend/index.html frontend/tsconfig.json frontend/vite.config.ts frontend/vite.analytics.ts frontend/vite.cssCompat.ts frontend/vite.cssFallbacks.ts frontend/vite.demoMeta.ts frontend/vite.themeBoot.ts ./
COPY frontend/public/ ./public/
COPY frontend/src/ ./src/
RUN npm run build

FROM nginx:1.28-alpine
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/frontend/dist/ /usr/share/nginx/html/
COPY --chmod=0444 LICENSE THIRD_PARTY_NOTICES.md /usr/share/nginx/html/
