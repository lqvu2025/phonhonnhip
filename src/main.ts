import './style.css';
import { GameApp } from './game/GameApp';

const appEl = document.querySelector<HTMLDivElement>('#app');
if (appEl) {
  const game = new GameApp(appEl);
  // Mở bằng ?debug để bài test tự động đọc được trạng thái game.
  if (new URLSearchParams(location.search).has('debug')) {
    (window as unknown as { __g: GameApp }).__g = game;
  }
}
