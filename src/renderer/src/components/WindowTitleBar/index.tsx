import classes from './WindowTitleBar.module.scss';

// Высота полосы; синхронизирована с height в WindowTitleBar.module.scss и высотой
// titleBarOverlay в main. Экспорт — для сдвига порталов-оверлеев под полосу
// (Drawer истории в окне чата).
export const TITLE_BAR_HEIGHT = 28;

export function WindowTitleBar({ title }: { title: string }): React.JSX.Element {
  return (
    <div className={classes.bar}>
      <span className={classes.title}>{title}</span>
    </div>
  );
}
