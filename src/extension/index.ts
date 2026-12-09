/**
 * 嘉立创 EDA 专业版扩展主进程入口 (编译为 IIFE globalName: edaEsbuildExportName)
 * 对应 extension.json 中的 headerMenus.registerFn 回调方法
 */

/** 声明嘉立创扩展沙盒注入的全局 eda 对象最小接口约束 */
declare const eda: {
  sys_IFrame: {
    openIFrame: (
      htmlFileName: string,
      width?: number,
      height?: number,
      id?: string,
      props?: {
        title?: string;
        minimizeButton?: boolean;
        maximizeButton?: boolean;
        grayscaleMask?: boolean;
      },
    ) => Promise<boolean>;
    showIFrame: (id?: string) => Promise<boolean>;
  };
  sys_MessageBus: {
    publishPublic: (topic: string, data: unknown) => void;
  };
  sys_Message?: {
    showToastMessage?: (msg: string, type?: string) => void;
  };
  sys_ToastMessage?: {
    showMessage?: (msg: string, type?: number) => void;
  };
};

const PANEL_IFRAME_ID = 'jlc_cost_pilot_sidebar_v1';
const BUS_TOPIC_CMD = 'jlc_cost_pilot:command';

/** 扩展生命周期激活函数 */
export function activate(_status?: string, _arg?: string): void {
  // 按需由用户点击顶栏菜单打开，不主动弹窗打扰用户正常启动
}

/** 打开非模态悬浮侧边栏比对窗口（grayscaleMask: false 保证用户可同时操作原理图画布） */
export async function openCostPilotPanel(): Promise<void> {
  try {
    const opened = await eda.sys_IFrame.openIFrame(
      '/iframe/panel.html',
      500,
      740,
      PANEL_IFRAME_ID,
      {
        title: 'JLC-CostPilot 实时选型平替比价与防烧板助手',
        minimizeButton: true,
        maximizeButton: true,
        grayscaleMask: false,
      },
    );
    if (!opened) {
      await eda.sys_IFrame.showIFrame(PANEL_IFRAME_ID);
    }
  } catch (err) {
    const msg = `打开比价面板异常: ${(err as Error).message}`;
    if (eda.sys_Message?.showToastMessage) {
      eda.sys_Message.showToastMessage(msg);
    } else if (eda.sys_ToastMessage?.showMessage) {
      eda.sys_ToastMessage.showMessage(msg);
    }
  }
}

/** 菜单快捷动作：比对当前原理图画布选中的元器件 */
export async function analyzeSelectedPart(): Promise<void> {
  await openCostPilotPanel();
  setTimeout(() => {
    try {
      eda.sys_MessageBus.publishPublic(BUS_TOPIC_CMD, { action: 'analyze_selected' });
    } catch {
      // 面板内部自检也将自动同步选中状态
    }
  }, 350);
}

/** 菜单快捷动作：对当前原理图全页执行整板成本刺客与防烧板体检 */
export async function scanCurrentSchematic(): Promise<void> {
  await openCostPilotPanel();
  setTimeout(() => {
    try {
      eda.sys_MessageBus.publishPublic(BUS_TOPIC_CMD, { action: 'scan_all' });
    } catch {
      // 面板内部按钮亦可随时触发
    }
  }, 350);
}
