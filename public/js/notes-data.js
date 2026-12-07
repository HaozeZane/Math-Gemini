// Step-by-step classroom speaking script, handwriting formulas, timing, and action cues
// Strictly aligned with all 6 scenes and 30 states (MAX = [3, 4, 2, 6, 4, 5])
export const TOTAL_PLAN_SECONDS = 180; // 3:00 target duration

export const NOTES = [
  {
    n: 'Introduction',
    p: 20,
    steps: [
      {
        say: 'A stone leaves a 3-metre cliff with this velocity.',
        write: '',
        timingTag: '先说再点',
        timing: '先自然说出这一句，说完点击按钮。',
        action: '点击「Split Components」为水平和竖直分量上色。'
      },
      {
        say: 'Horizontal speed is 21. Gravity changes the vertical part.',
        write: '',
        timingTag: '亮出再说',
        timing: '蓝/橙颜色亮出后说出，说完点击按钮。',
        action: '点击「Show Launch」显示初速度箭头与未知角 θ。'
      },
      {
        say: 'It launches at some speed and angle.',
        write: '',
        timingTag: '看图再说',
        timing: '初速度箭头出现后说出，说完点击按钮。',
        action: '点击「Ask Questions」依次显示四个问题和目标点。'
      },
      {
        say: "Let's answer four questions, starting with speed.",
        write: '',
        timingTag: '等完再说',
        timing: '等四个问题依次浮现后再说，说完切下一幕。',
        action: '点击「Next Scene ›」进入 Part (a) 初速率。'
      }
    ]
  },
  {
    n: 'Initial Speed',
    p: 35,
    steps: [
      {
        say: 'At t = 0, v(0) is ⟨21, 21√3⟩.',
        write: 't = 0\nv(0) = ⟨21, 21√3⟩',
        timingTag: '边说边写',
        timing: '在左侧边说边写这两行，写完再点击按钮。',
        action: '点击「Show Horizontal」画出蓝色水平分量。'
      },
      {
        say: 'Horizontal is 21.',
        write: '',
        timingTag: '亮出即说',
        timing: '蓝色箭头出现后说出，立刻点击下一步。',
        action: '点击「Show Vertical」画出橙色竖直分量。'
      },
      {
        say: 'Vertical is 21√3.',
        write: '',
        timingTag: '亮出即说',
        timing: '橙色箭头出现后说出，立刻点击下一步。',
        action: '点击「Combine Vectors」合成直角三角形（答案仍隐藏）。'
      },
      {
        say: 'By Pythagoras: 441 plus 1323 is 1764, and √1764 is 42.',
        write: '|v(0)| = √[21² + (21√3)²]\n= √(441 + 1323) = √1764\n= 42 m/s',
        timingTag: '边说边写',
        timing: '边说边写完三行计算，写出 42 m/s 后再点按钮核对！',
        action: '写完 = 42 m/s 后，点击「Reveal Speed」揭示答案。'
      },
      {
        say: 'Initial speed is 42 m/s. Next, the launch angle.',
        write: '',
        timingTag: '核对过渡',
        timing: '答案揭示后自然过渡，说完切下一幕。',
        action: '点击「Next Scene ›」进入 Part (b) 发射角。'
      }
    ]
  },
  {
    n: 'Launch Angle',
    p: 25,
    steps: [
      {
        say: 'Here, tan θ is 21√3 over 21, which is √3. So θ is 60°.',
        write: 'tan θ = 21√3 / 21 = √3\nθ = tan⁻¹(√3) = 60°',
        timingTag: '边说边写',
        timing: '利用同一三角形边说边写，写完 60° 再点击验证。',
        action: '点击「Reveal Angle」绘制角度弧并显示 θ = 60°。'
      },
      {
        say: 'It launches 60° above horizontal.',
        write: '',
        timingTag: '亮出再说',
        timing: '角度弧出现后说出，说完点击按钮。',
        action: '点击「Launch Direction」将三角形移回悬崖发射点。'
      },
      {
        say: "Now let's find the position in part (c).",
        write: '',
        timingTag: '移完再说',
        timing: '等三角形移到悬崖边后再说，说完切下一幕。',
        action: '点击「Next Scene ›」进入 Part (c) 位置向量。'
      }
    ]
  },
  {
    n: 'Position Vector',
    p: 45,
    steps: [
      {
        say: 'Put the origin on the ground under the cliff.',
        write: '',
        timingTag: '先说再点',
        timing: '说完点击按钮建立坐标系。',
        action: '点击「Build Axes」画出原点 O、坐标轴与 r(0) = ⟨0, 3⟩ m。'
      },
      {
        say: 'The stone starts at (0, 3). Split velocity.',
        write: '',
        timingTag: '看图再说',
        timing: '看到 r(0) = ⟨0, 3⟩ m 后说，说完点击按钮。',
        action: '点击「Split Velocity」将速度拆成蓝/橙两行。'
      },
      {
        say: 'Position is the integral of velocity.',
        write: '',
        timingTag: '短句过渡',
        timing: '说完立刻点击按钮引出积分式。',
        action: '点击「Integrate」显示 r(t) = ∫ v(t) dt。'
      },
      {
        say: 'Integrating gives 21t + C₁ and 21√3 t − 5t² + C₂. From r(0), C₁ is 0 and C₂ is 3.',
        write: 'r(t) = ⟨21t + C₁, 21√3 t − 5t² + C₂⟩\nr(0) = ⟨0, 3⟩ ⇒ C₁ = 0, C₂ = 3',
        timingTag: '边说边写',
        timing: '在左侧下方边说边写这两行，求出常数后再点击按钮。',
        action: '写完 C₁ = 0, C₂ = 3 后，点击「Show Position」揭示 r(t)。'
      },
      {
        say: "That gives our position vector. Let's draw the path.",
        write: '',
        timingTag: '核对再点',
        timing: '核对公式后说出，说完点击按钮拉远镜头。',
        action: '点击「Draw Path」拉远镜头并绘制完整抛物线。'
      },
      {
        say: 'It traces a parabola. Watch it move.',
        write: '',
        timingTag: '画完再说',
        timing: '等完整抛物线画完后说出，说完点击按钮播放。',
        action: '点击「Play Trajectory」播放轨迹与实时速度分量。'
      },
      {
        say: 'Horizontal speed stays constant; gravity slows vertical motion. Will it hit the target?',
        write: '',
        timingTag: '边播边说',
        timing: '边播动画边讲（可点下方 Apex 停在 69.15 m），讲完切下一幕。',
        action: '点击「Next Scene ›」进入 Part (d) 目标判定。'
      }
    ]
  },
  {
    n: 'Will It Hit the Target?',
    p: 45,
    steps: [
      {
        say: 'The target is 5 across and 3 above launch—at (5, 6).',
        write: 'Target = (5, 3 + 3) = (5, 6)',
        timingTag: '边说边写',
        timing: '强调起点高度为 3 m，边说边写 (5, 6)，写完点击按钮。',
        action: '点击「Show Target」显示目标点与 Δx = 5 m, Δy = 3 m。'
      },
      {
        say: "Let's launch in slow motion.",
        write: '',
        timingTag: '先说再点',
        timing: '看清目标位置后说，说完点击按钮发射。',
        action: '点击「Launch Stone」慢动作发射（到 x = 5 m 自动暂停）。'
      },
      {
        say: 'It stops at x = 5, so t is 5/21. Putting that into y gives 11.38 metres.',
        write: '21t = 5 ⇒ t = 5/21 s\ny(5/21) = 3 + 21√3(5/21) − 5(5/21)²\n≈ 11.38 m',
        timingTag: '停稳再写',
        timing: '等石头在 x = 5 m 自动停稳后边说边写，算出 11.38 m 再点按钮！',
        action: '写完 ≈ 11.38 m 后，点击「Compare Positions」显示高度差。'
      },
      {
        say: 'Target is at 6, so it passes 5.38 metres above.',
        write: '',
        timingTag: '亮出再说',
        timing: '竖直差距 ≈ 5.38 m 出现后说出，说完点击按钮。',
        action: '点击「Reveal Conclusion」显示最终判定。'
      },
      {
        say: "So it misses. Let's review.",
        write: '',
        timingTag: '短促收束',
        timing: '结论出现后说出，切入最后一幕总结。',
        action: '点击「Next Scene ›」进入 Conclusion。'
      }
    ]
  },
  {
    n: 'Conclusion',
    p: 10,
    steps: [
      {
        say: 'Four answers, one path.',
        write: '',
        timingTag: '快节奏引入',
        timing: '镜头到位即说，随后依次快速点击四条答案。',
        action: '点击「Reveal Speed」揭示初速率。'
      },
      {
        say: 'Initial speed: 42 m/s.',
        write: '',
        timingTag: '亮出即说',
        timing: '说完立刻点击下一步。',
        action: '点击「Reveal Angle」揭示发射角。'
      },
      {
        say: 'Launch angle: 60°.',
        write: '',
        timingTag: '亮出即说',
        timing: '说完立刻点击下一步。',
        action: '点击「Reveal Position」揭示位置向量。'
      },
      {
        say: 'Position vector gives the path.',
        write: '',
        timingTag: '亮出即说',
        timing: '说完立刻点击下一步。',
        action: '点击「Reveal Target」揭示目标结果。'
      },
      {
        say: 'Misses by 5.38 metres.',
        write: '',
        timingTag: '停顿收尾',
        timing: '说完停顿半秒，再点最终按钮。',
        action: '点击「Closing Line」揭示结尾标语并播放最终轨迹。'
      },
      {
        say: 'Velocity determines motion. Position predicts the path. Thank you.',
        write: '',
        timingTag: '随动画收尾',
        timing: '伴随石头最后一次飞过抛物线从容说出，演讲结束。',
        action: '演示完成（保留画面供提问，或用下方按钮重放）。'
      }
    ]
  }
];
