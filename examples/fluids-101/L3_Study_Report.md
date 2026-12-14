# L3 — From Pressure Difference to Airspeed

**Goal** — Infer wind-tunnel airspeed from a pressure reading and explain how a drifting zero affects the result.

## Pomodoro 1 · Understand (25 min)

### Recall prerequisites (5 min)

- Review [static, dynamic and total pressure](00_Fundamentals_Primer.html#3-static-dynamic-and-total-pressure). Identify which pressure each port measures.
- Review [air density](00_Fundamentals_Primer.html#1-what-makes-air-flow) and its SI unit.
- Check the [Mach number rule of thumb](00_Fundamentals_Primer.html#4-speed-of-sound-and-the-mach-number) for the incompressible model.

From memory, what happens to dynamic pressure when airspeed doubles at constant air density?

### Read the lesson (15 min)

A Pitot-static probe compares **total pressure** $p_t$ at its forward-facing stagnation port with the moving air's **static pressure** $p$. In steady, low-speed flow with the probe aligned to the stream, this difference gives the dynamic pressure.

$$q = p_t - p = \tfrac12 \rho U^2,\qquad U = \sqrt{\frac{2q}{\rho}}$$

Use pascals for $q$, $p_t$ and $p$, kilograms per cubic metre for density $\rho$, and metres per second for airspeed $U$. In a wind tunnel, this gives the local test-section speed. [Demo slides 1–2](L1_Slides.html#slide-1).

:::figure figures/diag_pressures.svg | The upstream-facing port senses total pressure at stagnation. A flush wall tap can sense static pressure.

**Read the figure.** Trace the flow and point to each port. Which pressure goes on the high side of the transducer?

**Sketch from memory.** Hide the figure and draw the flow direction and both pressure ports. Compare the port labels and arrows with the source.

:::explain Intuition in Turkish
Akış, probun öne bakan girişinde durma noktasına gelir. Bu noktadaki total pressure ile akışın static pressure değeri arasındaki farkı ölçeriz. Yoğunluk sabitse bu fark hızın karesiyle artar.
:::

A differential transducer reports voltage. Within its linear calibration range, subtract the **zero-flow voltage** $V_0$ before multiplying by the **sensitivity** $S$ in pascals per volt.

$$q = S(V - V_0)$$

Record the voltage with the fan off before taking a speed reading. A fresh tare corrects a constant baseline shift if the sensitivity stays the same. [Demo slide 3](L1_Slides.html#slide-3).

At fixed density, the same positive pressure bias raises the estimated speed by a larger percentage when $q$ is small. A $1\,\text{Pa}$ bias adds about $8\%$ to the speed at $q=6\,\text{Pa}$ and about $0.8\%$ at $q=60\,\text{Pa}$. [Demo slide 4](L1_Slides.html#slide-4).

### Critical parts (5 min)

- Check that the total pressure port faces the flow and the static port samples the same flow.
- Apply the current tare before converting pressure to speed, and carry the units through both steps.
- Check the assumptions of steady, low-speed, aligned flow and a valid linear calibration.

**Break (5 min).** Step away before attempting the problem.

## Pomodoro 2 · Practice and recall (25 min)

### Worked example and exam-style practice (15 min)

**Worked example.** A ventilation fan drives air through a test tunnel. What speed does the probe measure when the transducer reads $V = 0.44\,\text{V}$? The fan-off reading is $V_0 = 0.20\,\text{V}$ and the calibration factor is $S = 100\,\text{Pa/V}$.

**Assumptions.** The flow is steady and aligned with the probe. Treat the air as incompressible with $\rho = 1.20\,\text{kg/m}^3$. The calibration is linear over the measured range, and the zero stays fixed during this run.

1. Subtract the measured zero to get $V - V_0 = 0.24\,\text{V}$.
2. Convert voltage to pressure, $q = (100\,\text{Pa/V})(0.24\,\text{V}) = 24\,\text{Pa}$.
3. Solve $q = \tfrac12 \rho U^2$ for the speed. Take the positive square root.

$$U = \sqrt{\frac{2(24\,\text{Pa})}{1.20\,\text{kg/m}^3}} \approx 6.32\,\text{m/s}$$

**Dimensional check.** Multiplying $\text{Pa/V}$ by $\text{V}$ gives $\text{Pa}$. Now expand the pascal in base units.

$$\frac{\text{Pa}}{\text{kg}/\text{m}^3} = \frac{\text{kg}/(\text{m}\,\text{s}^2)}{\text{kg}/\text{m}^3} = \frac{\text{m}^2}{\text{s}^2}$$

The square root gives $\text{m/s}$. To check the calibration in reverse, a target speed $U_*$ requires a voltage $V_* = V_0 + \rho U_*^2/(2S)$. The second term has units of volts.

[Try the airspeed practice problem](L3_Slides.html#slide-1). Decide whether a second run meets the speed target. Record your decision and calculations on paper before opening the solution.

## No-notes recall

**10 min.** Return here after the problem and cover the lesson.

1. Which two pressures does a Pitot-static probe compare, and which one comes from the stagnation port?
2. How do you get airspeed from a transducer voltage? Name the inputs, the two steps and the resulting units.
3. Why does the same positive pressure offset cause a larger percentage error at low speed?

Check your answers against the lesson and write one sentence about what you missed or guessed. Start with reviews on days 1, 3 and 7, and retry difficult prompts sooner.
