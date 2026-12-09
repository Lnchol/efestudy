# L3 — From Pressure Difference to Airspeed

**Goal** — Infer wind-tunnel airspeed from a pressure reading and explain how a drifting zero affects the result.

---

## Before class (5 min)

- Review [static, dynamic and total pressure](00_Fundamentals_Primer.html#3-static-dynamic-and-total-pressure). Identify which pressures the two ports measure.
- Review [air density](00_Fundamentals_Primer.html#1-what-makes-air-flow) and its SI unit.
- Review the [Mach number rule of thumb](00_Fundamentals_Primer.html#4-speed-of-sound-and-the-mach-number) for using the incompressible model.

From memory, what happens to dynamic pressure when airspeed doubles at constant air density?

## After class (15–20 min)

### Pressure difference gives airspeed

A Pitot-static probe compares the **total pressure** $p_t$ at its forward-facing stagnation port with the **static pressure** $p$ of the moving air. In steady, low-speed flow with a probe aligned to the stream, this difference gives the dynamic pressure.

$$q = p_t - p = 	frac12 ho U^2, qquad U = sqrt{rac{2q}{ho}}$$

Use pascals for $q$, $p_t$ and $p$, kilograms per cubic metre for density $ho$, and metres per second for airspeed $U$. In a low-speed wind tunnel, this lets you estimate the local test-section speed from two pressure ports and a known air density. [Demo source, slides 1–2](L1_Slides.html#slide-1).

:::figure figures/diag_pressures.svg | The upstream-facing port senses total pressure at stagnation. A flush wall tap can sense static pressure.

:::explain Intuition in Turkish
Akış, probun öne bakan girişinde durma noktasına gelir. Bu noktadaki total pressure ile akışın static pressure değeri arasındaki farkı ölçeriz. Yoğunluk sabitse bu fark hızın karesiyle artar.
:::

### Calibration turns voltage into pressure

A differential transducer reports voltage. Within its linear calibration range, subtract the **zero-flow voltage** $V_0$ before multiplying by the **sensitivity** $S$.

$$q = S(V - V_0)$$

Use volts for $V$ and $V_0$ and pascals per volt for $S$. With both ports at the same pressure, the differential pressure is zero even if the electronics read a nonzero voltage. Record that voltage with the fan off before taking a speed reading. A fresh tare corrects a constant baseline shift if the sensitivity stays the same. [Demo source, slide 3](L1_Slides.html#slide-3).

### A drifting zero matters most at low speed

At fixed density, the same positive pressure bias raises the estimated speed by a larger **percentage** at low speed, where $q$ is small. If the true $q$ is $6,	ext{Pa}$, a $1,	ext{Pa}$ bias adds about $8%$ to the speed estimate. At $60,	ext{Pa}$, the same bias adds about $0.8%$. A fan-off reading before and after a run helps detect this drift. [Demo source, slide 4](L1_Slides.html#slide-4).

## Practice (15–25 min)

### Worked example

Suppose a low-speed tunnel has $ho = 1.20,	ext{kg/m}^3$. Its transducer has $S = 100,	ext{Pa/V}$ and a measured zero-flow voltage of $V_0 = 0.20,	ext{V}$. With the fan running, $V = 0.44,	ext{V}$.

1. Subtract the measured zero to get $V - V_0 = 0.24,	ext{V}$.
2. Convert voltage to pressure, $q = (100,	ext{Pa/V})(0.24,	ext{V}) = 24,	ext{Pa}$.
3. Use the incompressible model. The pressure-to-density ratio has units of $	ext{m}^2/	ext{s}^2$, so the square root gives $	ext{m/s}$.

$$U = sqrt{rac{2(24,	ext{Pa})}{1.20,	ext{kg/m}^3}} approx 6.32,	ext{m/s}$$

[Try the airspeed practice problem](L3_Slides.html#slide-1). Write down your pressure and airspeed with units before revealing the solution.

## No-notes recall

Return here after the problem and cover the lesson.

1. Which two pressures does a Pitot-static probe compare, and which one comes from the stagnation port?
2. How do you get airspeed from a transducer voltage? Name the inputs, the two steps and the resulting units.
3. Why does the same positive pressure offset cause a larger percentage error at low speed?

Write one sentence beginning **I still need to work on…** and revisit the prompts you missed after 1, 3 and 7 days.
