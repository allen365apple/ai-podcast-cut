// 最後更新：2026-12-26 00:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：視窗載入完馬上出現，不會被播放中的畫面更新擠掉
import { useEffect, useState, type ComponentType, type ReactNode } from "react";

// 把「條件掛載的對話框 / 面板」包成延後載入的元件：首包不含其程式碼，開啟時才抓對應 chunk。
// JSX 使用處完全不變；預設 fallback=null（對話框閃 spinner 反而突兀），面板類可傳同尺寸佔位。
//
// 不用 React.lazy + Suspense：Suspense 載入完之後的重繪是最低優先，播放時畫面每一幀都在更新，
// 那個重繪會一直排不到，看起來就是「按了輸出沒反應」。這裡載入完用一般的 state 更新。
export default function lazyOverlay<P extends object>(load: () => Promise<{ default: ComponentType<P> }>, fallback: ReactNode = null) {
  let Loaded: ComponentType<P> | null = null;
  return function LazyOverlay(props: P) {
    const [state, setState] = useState<{ error?: unknown } | null>(null);
    useEffect(() => {
      if (Loaded) return;
      let live = true;
      load().then(
        (m) => {
          Loaded = m.default;
          if (live) setState({});
        },
        (error: unknown) => {
          if (live) setState({ error });
        },
      );
      return () => {
        live = false;
      };
    }, []);
    // 跟 lazy 一樣：載入失敗在繪製時丟出來，交給外層的錯誤邊界
    if (state && "error" in state) throw state.error;
    return Loaded ? <Loaded {...props} /> : <>{fallback}</>;
  };
}
