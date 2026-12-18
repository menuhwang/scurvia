# Scurvia

아이패드 Safari에서 시험 CSV를 그래프로 바로 확인하는 웹 뷰어입니다.
CSV는 서버로 올라가지 않고 브라우저 안에서만 읽습니다.

## 사용법

1. `CSV 열기`로 파일 앱에서 CSV를 하나 고릅니다. (UTF-8, EUC-KR 모두 읽음)
2. 시간 열은 자동으로 고르며, `시간 열`에서 바꿀 수 있습니다.
3. 위쪽 채널 버튼을 눌러 보고 싶은 채널을 켜고 끕니다.
4. 그래프 위에서
   - 두 손가락 벌리기·모으기: 시간축 확대·축소
   - 한 손가락 좌우 끌기: 시간축 이동
5. `전체 보기`: 처음 범위로 복귀 / `Y축 맞춤`: 지금 보이는 시간 범위에 세로축만 맞춤

데스크톱 브라우저에서는 마우스 휠로 확대, 드래그로 이동합니다.

## 개발

```bash
npm install
npm run dev      # 같은 Wi-Fi의 아이패드에서 표시되는 Network 주소로 접속
npm run build    # dist/ 에 정적 파일 생성
```

- Vite + TypeScript, 그래프는 [uPlot](https://github.com/leeoniya/uPlot), CSV 파싱은 [PapaParse](https://www.papaparse.com/)
- `src/csv.ts`: 파일 읽기(인코딩 판별), 시간 열·채널 열 판별
- `src/chart.ts`: uPlot 그래프, 전체 보기·Y축 맞춤
- `src/touch.ts`: 핀치 확대·한 손가락 이동
- `src/main.ts`: 화면 연결

## 배포

`main`에 푸시하면 GitHub Actions가 GitHub Pages로 배포합니다.
처음 한 번은 저장소 **Settings → Pages → Source**를 `GitHub Actions`로 바꿔야 합니다.
