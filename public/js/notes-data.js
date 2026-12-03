// Speaker script and step-by-step operational cues (reusing original NOTES data)
export const TOTAL_PLAN_SECONDS = 180; // 3:00 target duration

export const NOTES = [
  {
    n: 'Introduction',
    p: 20,
    say: 'Here are two vector functions. They look almost the same: in r₂, sine and cosine have simply traded places. So how do their paths around the unit circle differ? Where do they move? Where do they start? And how do they move?',
    cue: '无需手写。点「Add r₂」：r₂ 出现并交换 sin/cos；再依次点 Question 1 / 2 / 3 抛出三个问题（先别给答案），完成后点「Next scene」。',
    steps: [
      {
        focus: '引入第一个向量函数 r₁(t) = ⟨cos t, sin t⟩，让观众先看清标准参数形式。',
        write: '无需手写。',
        act: '说 “Here are two vector functions...” 时点击底部「Add r₂」，触发 r₂ 出现并交换 sin t 与 cos t 的位置。',
        note: '等待约 2 秒交换动画完整播放完毕后再继续发问。'
      },
      {
        focus: '指出 r₂(t) = ⟨sin t, cos t⟩ 只是将 sin 与 cos 互换位置，引出核心对比问题。',
        write: '无需手写（可在口头强调 traded places）。',
        act: '准备抛出第一个子问题时，点击「Question 1」。',
        note: '本幕只提出悬念，不要提前剧透答案。'
      },
      {
        focus: '提问 1：“Where do they move?”（它们的几何轨迹在哪里？）',
        write: '无需手写。',
        act: '紧接着提问起点问题时，点击「Question 2」。',
        note: '语速自然停顿，给学生半秒思考空间。'
      },
      {
        focus: '提问 2：“Where do they start?”（它们从哪里出发？）',
        write: '无需手写。',
        act: '提出最后一个关于运动方向的问题时，点击「Question 3」。',
        note: '保持与前两个问题一致的节奏。'
      },
      {
        focus: '提问 3：“How do they move?”（它们如何运动？），完成开场三问。',
        write: '无需手写。',
        act: '三问全部亮出后，点击「Next scene」进入第二幕推导轨迹。',
        note: '进入下一幕后公式会自动缩放移至左上角。'
      }
    ]
  },
  {
    n: 'Same geometric path',
    p: 35,
    say: 'Where do they move? For r₁, x is cos t and y is sin t, so x² + y² is cos² t + sin² t, which is 1. For r₂, x is sin t and y is cos t, and the sum is again 1. Both satisfy x² + y² = 1, so both stay on the unit circle.',
    cue: '平板手写：r₁: x=cos t, y=sin t → x²+y²=cos²t+sin²t=1；r₂: x=sin t, y=cos t → x²+y²=sin²t+cos²t=1；∴ x²+y²=1。写完点「Show the circle」，再点「Next scene」。',
    steps: [
      {
        focus: '分别验证 r₁ 与 r₂ 的横纵坐标平方和恒等于 1，推导两者都满足单位圆方程。',
        write: '在左侧空白区手写：\nr₁: x = cos t, y = sin t ⇒ x² + y² = cos²t + sin²t = 1\nr₂: x = sin t, y = cos t ⇒ x² + y² = sin²t + cos²t = 1\n∴ x² + y² = 1',
        act: '手写完 “∴ x² + y² = 1” 并说出 “both stay on the unit circle” 时，点击「Show the circle」画出单位圆。',
        note: '如需修改笔迹：双指轻点撤销、三指轻点重做、触控笔静按 0.2s 激活小橡皮擦。'
      },
      {
        focus: '结合右侧动态绘出的单位圆与双点轨迹，总结：两者在同一条几何路径（单位圆）上运动。',
        write: '可保留刚才的推导板书，无需额外擦除（各幕笔记独立保存）。',
        act: '总结完毕后点击「Next scene」进入第三幕分析起点。',
        note: '翻页不会影响本幕已写手写笔记。'
      }
    ]
  },
  {
    n: 'Different starting points',
    p: 35,
    say: 'Where do they start? At t = 0, cos 0 is 1 and sin 0 is 0, so r₁(0) is the point (1, 0): three o’clock. For r₂, sin 0 is 0 and cos 0 is 1, so r₂(0) is (0, 1): twelve o’clock. Same circle, different starting points.',
    cue: '手写：t=0；cos0=1, sin0=0；r₁(0)=⟨1,0⟩；r₂(0)=⟨0,1⟩。每写完一个，点按钮揭示对应的点（先 Reveal r₁(0)，再 Reveal r₂(0)），完成后点「Next scene」。',
    steps: [
      {
        focus: '代入初始参数 t = 0，计算 r₁(0) 的起点坐标。',
        write: '在左侧手写：\nt = 0:  cos 0 = 1,  sin 0 = 0\nr₁(0) = ⟨1, 0⟩',
        act: '写完 r₁(0) = ⟨1, 0⟩ 后立即点击「Reveal r₁(0)」，在圆上揭示 3 点钟方向的蓝色起点 ⟨1, 0⟩。',
        note: '用钟表位置 “three o’clock” 帮助观众建立直观空间印象。'
      },
      {
        focus: '继续在 t = 0 下计算 r₂(0) 的起点坐标。',
        write: '继续手写：\nr₂(0) = ⟨0, 1⟩',
        act: '写完 r₂(0) = ⟨0, 1⟩ 后点击「Reveal r₂(0)」，在圆顶揭示 12 点钟方向的橙色起点 ⟨0, 1⟩。',
        note: '先算后点按钮，让板书推导与视觉反馈严格同步。'
      },
      {
        focus: '对比两个起点：同一个单位圆，但出发位置不同（3 点钟 vs 12 点钟）。',
        write: '无需新增手写。',
        act: '说完 “Same circle, different starting points.” 后点击「Next scene」进入第四幕运动分析。',
        note: '下一幕将出现专属播放、合并与角度跳转远程控制。'
      }
    ]
  },
  {
    n: 'Opposite directions',
    p: 65,
    say: 'How do they move? Both use the same parameter t. As t grows, r₁ starts at three o’clock and turns counterclockwise; its angle is t. But r₂ starts at twelve o’clock and turns clockwise; its angle from the positive x-axis is π/2 − t, which shrinks. At π/2, r₁ is at the top and r₂ is at the right. They sit on the same circle, moving in opposite directions.',
    cue: '点 Play 播放连续运动；用 0、π/2、π、3π/2、2π 按钮定格讲解坐标与角度 θ₁=t、θ₂=π/2−t；可点 Merge 合并双圆直观对比反向运动与 t=π/4 相遇；讲完点「Next scene」。',
    steps: [
      {
        focus: '随参数 t 增大：r₁ 从 3 点钟逆时针旋转（θ₁ = t），r₂ 从 12 点钟顺时针旋转（θ₂ = π/2 − t 递减）。在 t = π/2 时 r₁ 到顶部 ⟨0, 1⟩、r₂ 到右侧 ⟨1, 0⟩。',
        write: '可选手写补充角度关系 θ₂ = π/2 − t，或直接在图形上圈注切向量箭头方向。',
        act: '1. 先点下方「Play」观察连续反向旋转；\n2. 点「π/2」定格验证两者的位置互换；\n3. 点「Merge」将双圆合并为同一单位圆，再次点「Reset」→「Play」展示同一圆上逆/顺时针反向运动（在 t = π/4 处相遇）；\n4. 讲完后点底部「Next scene」进入总结。',
        note: '本幕所有播放、暂停、重置、合并与角度快捷跳转均可直接在下方专属面板一键操控。'
      }
    ]
  },
  {
    n: 'Conclusion',
    p: 25,
    say: 'So: the same geometric path, different starting points, and opposite directions of motion. In fact r₂(t) equals r₁(π/2 − t): the π/2 shifts the starting point, and the minus t reverses the direction. Same geometry. Different parametrizations.',
    cue: '依次点 Same path → Starts → Directions → The link → Conclusion，逐步揭示三条结论、代数恒等式与最终总结语。',
    steps: [
      {
        focus: '准备收束全场，回顾刚才三个核心问题的结论。',
        write: '无需手写。',
        act: '说出第一条总结时点击「Same path」揭示 “Same geometric path.”。',
        note: '右侧单位圆会同步展示双点轨迹。'
      },
      {
        focus: '确认第一条结论：几何轨迹完全相同（都在单位圆上）。',
        write: '无需手写。',
        act: '说到起点差异时点击「Starts」揭示 “Different starting points.”。',
        note: '图形会自动回到 t = 0 突出显示两个不同的起点圆环。'
      },
      {
        focus: '确认第二条结论：起点不同（⟨1, 0⟩ 与 ⟨0, 1⟩）。',
        write: '无需手写。',
        act: '说到运动方向时点击「Directions」揭示 “Opposite directions of motion.”。',
        note: '图形恢复运动并显示反向切线速度箭头。'
      },
      {
        focus: '确认第三条结论：运动方向相反（逆时针 vs 顺时针），引出背后的代数本质。',
        write: '准备在恒等式出现后按需圈点。',
        act: '说 “In fact r₂(t) equals r₁(π/2 − t)...” 时点击「The link」揭示核心恒等式。',
        note: '恒等式下方自带 “shifts the start” 与 “reverses the motion” 注释。'
      },
      {
        focus: '解析恒等式 r₂(t) = r₁(π/2 − t)：π/2 平移起点，−t 反转运动方向。',
        write: '可在平板恒等式旁轻点或下划线强调 π/2 与 −t。',
        act: '说出最后升华句时点击「Conclusion」揭示 “Same geometry. Different parametrizations.”。',
        note: '前四行会自动柔化降暗，突出最终核心思想。'
      },
      {
        focus: '定格最终结论：“Same geometry. Different parametrizations.” 演示圆满结束。',
        write: '保留板书供问答交流。',
        act: '已到达全片最后一步（Next 已自动禁用）；如需回顾提问可点击「Previous」回退。',
        note: '注意观察顶部计时器控制在 3:00 左右收尾。'
      }
    ]
  }
];
