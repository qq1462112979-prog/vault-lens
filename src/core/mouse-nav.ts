/**
 * 为指定容器绑定鼠标后退侧键（XButton1，button === 3）返回上一级目录。
 * 在对应 window 的捕获阶段拦截 mousedown / mouseup / auxclick，
 * 严格按指针命中区域生效，不干扰正文编辑区或弹窗的原生侧键行为。
 */
export function bindMouseBackGoUp(
  container: HTMLElement,
  options: {
    isEnabled: () => boolean;
    onGoUp: () => void;
  }
): () => void {
  const win = container.ownerDocument.defaultView ?? window;
  let lastHandledAt = 0;

  const isTargetInside = (evt: MouseEvent): boolean => {
    const target = evt.target;
    return target instanceof Node && container.contains(target);
  };

  const swallow = (evt: MouseEvent): void => {
    evt.preventDefault();
    evt.stopPropagation();
    evt.stopImmediatePropagation();
  };

  const onMouseDown = (evt: MouseEvent) => {
    if (evt.button !== 3) return;
    if (!options.isEnabled()) return;
    if (!isTargetInside(evt)) return;
    swallow(evt);
  };

  const onMouseUp = (evt: MouseEvent) => {
    if (evt.button !== 3) return;
    if (!options.isEnabled()) return;
    if (!isTargetInside(evt)) return;

    swallow(evt);
    lastHandledAt = Date.now();
    // 延后至微任务执行，避免视图重绘销毁目标节点后干扰同次点击的 auxclick 清理
    queueMicrotask(() => {
      if (options.isEnabled()) {
        options.onGoUp();
      }
    });
  };

  const onAuxClick = (evt: MouseEvent) => {
    if (evt.button !== 3) return;
    if (!options.isEnabled()) return;
    if (Date.now() - lastHandledAt < 120 || isTargetInside(evt)) {
      swallow(evt);
    }
  };

  win.addEventListener("mousedown", onMouseDown, true);
  win.addEventListener("mouseup", onMouseUp, true);
  win.addEventListener("auxclick", onAuxClick, true);

  return () => {
    win.removeEventListener("mousedown", onMouseDown, true);
    win.removeEventListener("mouseup", onMouseUp, true);
    win.removeEventListener("auxclick", onAuxClick, true);
  };
}

