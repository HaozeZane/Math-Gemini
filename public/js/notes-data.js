// Speaker script and step-by-step operational cues (aligned with main branch Presenter Mode)
export const TOTAL_PLAN_SECONDS = 180; // 3:00 target duration

export const NOTES = [
  {
    n: 'Introduction',
    p: 15,
    say: 'Today, we have a stone thrown from a three-metre cliff. Its velocity is given by v(t) = ⟨21, 21√3 − 10t⟩. Blue is the horizontal velocity, and orange is the vertical velocity. The stone leaves at an angle. Let’s answer these four questions.',
    cue: '无需手写。依次点「Split Components」上色 →「Show Launch」显示初速度与角度 →「Ask Questions」抛出四问（先别给答案），完成后点「Next Scene ›」。',
    steps: [
      {
        focus: '引入抛体运动背景与速度向量公式 v(t) = ⟨21, 21√3 − 10t⟩ m/s，先让观众看清题目条件。',
        write: '无需手写。',
        act: '说完 “Today, we have a stone thrown from a three-metre cliff. Its velocity is given by v(t) = ⟨21, 21√3 − 10t⟩.” 后，点击底部「Split Components」，将水平与竖直分量分别标为蓝色和橙色。',
        note: '先看向观众，随后指向画面中央的速度向量公式；此时不要提前解释答案。'
      },
      {
        focus: '说明两个速度分量及颜色含义：蓝色 21 是水平速度，橙色 21√3 − 10t 是竖直速度。',
        write: '无需手写。',
        act: '等蓝/橙颜色与标签亮出后，说出 “Blue is the horizontal velocity, and orange is the vertical velocity.”，说完立即点击「Show Launch」，在悬崖边缘画出初速度箭头 v(0) 与未知发射角 θ。',
        note: '可用触控笔悬空指向两个分量，注意不要触屏留下多余笔迹。'
      },
      {
        focus: '结合悬崖上的初速度箭头，引出石头以某一速率和角度飞出的物理直觉。',
        write: '无需手写。',
        act: '看到初速度箭头与 θ 出现后，说出 “The stone leaves at an angle.”，说完点击「Ask Questions」，依次浮现四个小问并亮出右侧橙色目标点。',
        note: '不要提前公布 42 m/s 或 60°，也不要提前说明目标是否命中。'
      },
      {
        focus: '展示全部四个小问：(a) How fast? (b) At what angle? (c) Where is the stone? (d) Will it hit the target?。',
        write: '无需手写。',
        act: '等待约 2 秒让四个问题依次完全浮现，说出 “Let’s answer these four questions.” 后，点击「Next Scene ›」进入 Part (a) 初速率推导。',
        note: '进入下一幕后速度公式会自动缩小移至左上角，为左侧腾出手写空间。'
      }
    ]
  },
  {
    n: 'Initial Speed',
    p: 35,
    say: 'First, we find the initial speed. Let t equal zero, so v(0) is ⟨21, 21√3⟩. The horizontal component is twenty-one, and the vertical component is twenty-one root three. Using Pythagoras, we find the magnitude. So the initial speed is forty-two metres per second.',
    cue: '在左侧速度公式下方手写 t=0 与 v(0)=⟨21, 21√3⟩；依次点「Show Horizontal」→「Show Vertical」→「Combine Vectors」合成三角形；再手写勾股定理算出 42 m/s，写完点「Reveal Speed」核对，最后点「Next Scene ›」。',
    steps: [
      {
        focus: '解释 “initial” 即 t = 0，代入速度向量求初速度向量 v(0)。',
        write: '在左侧原始速度公式下方边说边写：\nt = 0\nv(0) = ⟨21, 21√3⟩',
        act: '边说 “First, we find the initial speed. Let t equal zero, so v(0) is ⟨21, 21√3⟩.” 边写完两行；写完后点击「Show Horizontal」，在右侧速度平面画出蓝色水平箭头 21 m/s。',
        note: '注意口头区分：speed 是标量（大小），velocity 是向量。如需修改笔迹可双指轻点撤销、长按 0.2s 擦除。'
      },
      {
        focus: '确认水平初速度分量为 21 m/s。',
        write: '无需手写。',
        act: '蓝色箭头出现后，指向蓝色水平箭头并说出 “The horizontal component is twenty-one.”，说完点击「Show Vertical」，画出橙色竖直箭头 21√3 m/s。',
        note: '节奏紧凑，说完即点下一步。'
      },
      {
        focus: '确认竖直初速度分量为 21√3 m/s，准备将两分量合成为直角三角形。',
        write: '无需手写。',
        act: '橙色箭头出现后，指向橙色竖直箭头并说出 “and the vertical component is twenty-one root three.”，说完点击「Combine Vectors」，橙色箭头平移至蓝色末端并合成斜边 |v(0)| = ?。',
        note: '等待约 1 秒让速度直角三角形完成平移合成；此时答案仍是问号，先推导再揭示。'
      },
      {
        focus: '对直角三角形使用勾股定理，计算初速度大小（标量 speed）。',
        write: '在左侧 v(0) 下方边说边写：\n|v(0)| = √[21² + (21√3)²]\n= √1764\n= 42 m/s',
        act: '说出 “Using Pythagoras, we find the magnitude.” 同时开始手写三行计算；写出 “= 42 m/s” 后立即点击「Reveal Speed」，在斜边揭示答案 |v(0)| = 42 m/s。',
        note: '说完英文后可安静写完剩余算式，不必逐个朗读数字；无需额外写出 441 和 1323，以节省课堂时间。'
      },
      {
        focus: '核对板书与画面结果，总结初始速率为 42 m/s。',
        write: '可保留当前板书，无需擦除（各幕笔迹独立保存）。',
        act: '斜边显示 42 m/s 后，说出 “So the initial speed is forty-two metres per second.”，说完点击「Next Scene ›」进入 Part (b) 发射角。',
        note: '下一幕会自动继承这个速度直角三角形。'
      }
    ]
  },
  {
    n: 'Launch Angle',
    p: 20,
    say: 'Next, we use the same triangle to find the angle. Tangent is opposite over adjacent, so tan θ is 21√3 over 21, which is √3. So the launch angle is sixty degrees. Now we find the position vector.',
    cue: '在左侧空白区手写 tan θ = 21√3 / 21 = √3 与 θ = tan⁻¹(√3) = 60°；写完点「Reveal Angle」验证 60°；再点「Launch Direction」将三角形移回悬崖边，最后点「Next Scene ›」。',
    steps: [
      {
        focus: '沿用上一幕的速度直角三角形，利用 tan θ = 对边 / 邻边 推导发射角 θ。',
        write: '在左侧空白区域边说边写：\ntan θ = 21√3 / 21\n= √3\nθ = tan⁻¹(√3) = 60°',
        act: '边说 “Next, we use the same triangle to find the angle. Tangent is opposite over adjacent, so tan θ is 21√3 over 21, which is √3.” 边写完三行推导；写出 60° 后点击「Reveal Angle」，在三角形内画出角度弧并标出 θ = 60°。',
        note: '先手写得出 60° 再按按钮核对；角度以正水平方向逆时针向上为参考。'
      },
      {
        focus: '确认发射角为 60°，并将抽象的速度三角形对应回实际的悬崖发射场景。',
        write: '无需手写。',
        act: '看到 θ = 60° 弧线绘出后，说出 “So the launch angle is sixty degrees.”，说完点击「Launch Direction」，速度三角形平滑缩小并平移到悬崖发射点。',
        note: '等待约 1 秒观看速度三角形完成向悬崖边缘的过渡动画。'
      },
      {
        focus: '完成前两问，自然过渡到 Part (c) 位置向量。',
        write: '无需手写。',
        act: '等速度三角形在悬崖边停稳后，说出 “Now we find the position vector.”，随即点击「Next Scene ›」进入第四幕。',
        note: '下一幕将在悬崖下方建立直角坐标系。'
      }
    ]
  },
  {
    n: 'Position Vector',
    p: 50,
    say: 'We choose the ground as our reference level, so the initial position is zero, three. To find position, we integrate velocity. We integrate both components. Using the initial position, C one is zero, and C two is three. This gives our position vector. The position vector gives a parabola. Horizontal velocity stays constant, while vertical velocity decreases.',
    cue: '依次点「Build Axes」建系 →「Split Velocity」拆速度 →「Integrate」出积分式；在左侧手写积分向量及 C₁=0, C₂=3，点「Show Position」揭示答案；再点「Draw Path」画抛物线 →「Play Trajectory」播放动画，最后点「Next Scene ›」。',
    steps: [
      {
        focus: '选定地面作为高度参考基准，准备在悬崖边缘正下方建立坐标系。',
        write: '无需手写。',
        act: '说出 “We choose the ground as our reference level,” 后，点击「Build Axes」，在悬崖底部建立原点 O、坐标轴并标出初始位置 r(0) = ⟨0, 3⟩ m。',
        note: '原点 O 位于悬崖边缘正下方的地面，x 轴向右，y 轴向上。'
      },
      {
        focus: '结合画面确认初始位置 r(0) = ⟨0, 3⟩ m，准备拆分速度向量以便逐分量积分。',
        write: '无需手写，右侧图形已经直接显示 r(0) = ⟨0, 3⟩ m。',
        act: '指向右侧 r(0) = ⟨0, 3⟩ m 并说出 “so the initial position is zero, three.”，说完点击「Split Velocity」，左侧将速度方程拆成蓝/橙两行。',
        note: '拆成两行后，常数水平速度与受重力影响的竖直速度一目了然。'
      },
      {
        focus: '点明核心微积分关系：位置向量是速度向量的积分。',
        write: '无需手写（积分关系式将由网页直接显示）。',
        act: '说出 “To find position, we integrate velocity.”，说完点击「Integrate」，在速度分量下方显示 r(t) = ∫ v(t) dt。',
        note: '网页已直接给出积分公式，无需重复手写，直接准备写下一步的具体积分结果。'
      },
      {
        focus: '对水平和竖直分量分别积分，并代入初始位置 r(0) = ⟨0, 3⟩ 确定积分常数 C₁ = 0、C₂ = 3。',
        write: '在左侧积分公式下方空白区边说边写：\nr(t) = ⟨21t + C₁, 21√3t − 5t² + C₂⟩\nr(0) = ⟨0, 3⟩\nC₁ = 0, C₂ = 3',
        act: '先说 “We integrate both components.” 同时写出积分后的向量；再说 “Using the initial position, C one is zero, and C two is three.” 同时写完 r(0) 与常数结果；全部写完后点击「Show Position」揭示最终位置向量。',
        note: '如果一行写不下，可将向量的两个分量分成两行书写；注意不要写入右侧坐标系和悬崖区域。'
      },
      {
        focus: '核对网页揭示的最终位置向量 r(t) = ⟨21t, 3 + 21√3 t − 5t²⟩ m。',
        write: '无需重复书写最终答案（已由网页清晰揭示）。',
        act: '说出 “This gives our position vector.” 强调积分常数已确定，说完点击「Draw Path」，镜头平滑拉远并按真实方程绘制整条抛物线。',
        note: '等待约 1.5 秒让镜头拉远且抛物线虚线完整画完。'
      },
      {
        focus: '指出二次位置函数对应的几何轨迹是一条抛物线，准备播放实时运动。',
        write: '无需手写。',
        act: '等完整抛物线出现后，说出 “The position vector gives a parabola.”，说完点击「Play Trajectory」播放石头沿抛物线的实时运动与实时速度分量。',
        note: '进入下一步后手机底部会自动出现播放/暂停与特殊时刻跳转遥控面板。'
      },
      {
        focus: '结合实时动画强调物理规律：蓝色水平速度保持恒定，橙色竖直速度持续减小。',
        write: '无需手写。',
        act: '边播放动画边说出 “Horizontal velocity stays constant, while vertical velocity decreases.”；观察石头沿轨迹飞过后，点击「Next Scene ›」进入 Part (d) 目标判定。',
        note: '注意不要说 “gravity slows vertical motion”，因为下降阶段竖直速率会增大，应准确说 “vertical velocity decreases”。下方 Apex、Landing 按钮仅在需要额外答疑时使用，非本场必需操作。'
      }
    ]
  },
  {
    n: 'Will It Hit the Target?',
    p: 45,
    say: 'The target is five metres across and three metres above the launch point, so it is at five, six. Let’s check the stone at x equals five. First, we find the time. Then we substitute it into the vertical position. The target is at six metres, so the stone passes above it. Therefore, it misses the target.',
    cue: '左侧手写 Target=(5, 6) 后点「Show Target」→ 点「Launch Stone」等慢动作在 x=5 m 停稳 → 手写 21t=5、t=5/21 s 与 y(5/21)≈11.38 m 后点「Compare Positions」→ 手写 11.38−6=5.38 m 后点「Reveal Conclusion」，最后点「Next Scene ›」。',
    steps: [
      {
        focus: '由目标相对发射点的水平与竖直偏移（右 5 m、上 3 m）及发射高度 3 m，确定目标绝对坐标 (5, 6)。',
        write: '在左侧空白区边说边写：\nTarget = (5, 6)',
        act: '边说 “The target is five metres across and three metres above the launch point, so it is at five, six.” 边写完 Target = (5, 6)，写完点击「Show Target」，在悬崖右侧显示目标点及 Δx = 5 m、Δy = 3 m 辅助线。',
        note: '题目中的竖直距离按发射点上方 3 m 理解，因此目标绝对高度为 3 + 3 = 6 m，而非 3 m。'
      },
      {
        focus: '发射石头，以慢动作观察其到达水平位置 x = 5 m 时的高度。',
        write: '无需手写。',
        act: '看清目标位置后，说出 “Let’s check the stone at x equals five.”，说完点击「Launch Stone」触发慢动作飞行。',
        note: '等待约 2.4 秒慢动作播放完毕，石头会在 x = 5 m 处精确自动暂停。'
      },
      {
        focus: '先由水平位置求时间 t = 5/21 s，再代入竖直位置函数算出 y(5/21) ≈ 11.38 m。',
        write: '在左侧空白区按两段手写：\n21t = 5\nt = 5/21 s\ny(5/21) = 3 + 5√3 − 125/441\n≈ 11.38 m',
        act: '等动画在 x = 5 m 暂停后：说 “First, we find the time.” 时写出 21t = 5 与 t = 5/21 s；说 “Then we substitute it into the vertical position.” 时写出化简后的代入式与 ≈ 11.38 m；算完后点击「Compare Positions」，在图上亮出 (5, 11.38)、(5, 6) 与竖直差距线。',
        note: '使用化简后的 3 + 5√3 − 125/441 避免表达式过长；注意这是网页动画暂停以便计算，不是石头物理上停在空中。'
      },
      {
        focus: '将石头高度 11.38 m 与目标高度 6 m 对比，算出同一水平位置的竖直高度差 5.38 m。',
        write: '在左侧算式下方边说边写：\n11.38 − 6 = 5.38 m',
        act: '边说 “The target is at six metres, so the stone passes above it.” 边写完 11.38 − 6 = 5.38 m，写完点击「Reveal Conclusion」，在坐标轴下方显示结论文字。',
        note: '5.38 m 是 x = 5 m 处的竖直高度差，不是石头与目标之间的最短直线距离。'
      },
      {
        focus: '给出明确判定：石头从目标上方掠过，未命中目标。',
        write: '无需手写。',
        act: '结论文字出现后，说出 “Therefore, it misses the target.”，随即点击「Next Scene ›」进入最后一幕总结。',
        note: '准备在约 15 秒内干脆完成收尾。'
      }
    ]
  },
  {
    n: 'Conclusion',
    p: 15,
    say: 'To sum up: forty-two metres per second, sixty degrees, the position vector gives the path, and the stone misses the target. Velocity determines motion. Position predicts the path. Thank you.',
    cue: '无需手写。依次点「Reveal Speed」→「Reveal Angle」→「Reveal Position」→「Reveal Target」→「Closing Line」，伴随最终抛物线动画说出结语并结束演讲。',
    steps: [
      {
        focus: '镜头拉远至完整抛物线，准备快速总结四个问题的答案。',
        write: '无需手写。',
        act: '说出 “To sum up:” 后，立即点击「Reveal Speed」揭示初始速率 42 m/s。',
        note: '本幕节奏轻快流畅，每条答案约 1–2 秒。'
      },
      {
        focus: '回顾 (a) 初始速率为 42 m/s。',
        write: '无需手写。',
        act: '亮出 42 m/s 时说出 “forty-two metres per second,”，随即点击「Reveal Angle」揭示发射角 60°。',
        note: '右侧发射点会同步显示速度三角形与速率标记。'
      },
      {
        focus: '回顾 (b) 发射角为 60°。',
        write: '无需手写。',
        act: '亮出 60° 时说出 “sixty degrees,”，随即点击「Reveal Position」揭示位置向量公式。',
        note: '右侧同步显示 θ = 60°。'
      },
      {
        focus: '回顾 (c) 位置向量确定整条抛物线轨迹。',
        write: '无需手写。',
        act: '亮出位置向量时说出 “the position vector gives the path,”，随即点击「Reveal Target」揭示未命中结果。',
        note: '保持自然连贯的收束语气。'
      },
      {
        focus: '回顾 (d) 石头未命中目标（高出约 5.38 m），准备引出最终结语。',
        write: '无需手写。',
        act: '亮出 Missed by ≈ 5.38 m 时说出 “and the stone misses the target.”，停顿半秒后点击「Closing Line」，揭示结尾标语并播放石头最后一次飞越抛物线。',
        note: '左侧四条答案会自动柔化降暗，将视觉焦点集中到右上方的最终标语与抛物线上。'
      },
      {
        focus: '定格最终核心结语：“Velocity determines motion. Position predicts the path.”，圆满结束演讲。',
        write: '无需手写。',
        act: '伴随最终抛物线动画从容说出 “Velocity determines motion. Position predicts the path. Thank you.”，说完即结束。',
        note: '说完 Thank you 后停止操作并保留最终画面供问答，不要继续重复播放动画；注意观察顶部 3:00 计时器。'
      }
    ]
  }
];
