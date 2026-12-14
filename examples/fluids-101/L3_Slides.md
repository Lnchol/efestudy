:::kicker Regular Course · Practice
# Airspeed practice problem

A ventilation fan must produce at least $10.0\,\text{m/s}$ at the probe. The fan-off reading has drifted from $0.20\,\text{V}$ to $0.26\,\text{V}$. The running reading is $0.80\,\text{V}$.

Assume steady, aligned flow, constant $\rho = 1.20\,\text{kg/m}^3$ and linear calibration with $S = 100\,\text{Pa/V}$. Treat the readings as exact for this exercise.

:::quiz **Does the fan meet the target?** Before revealing the answer, write down your chosen zero, pressure, speed and minimum running voltage with units. Predict how using the old zero would change your decision. | **Below target.** Subtract the current zero to get $0.80 - 0.26 = 0.54\,\text{V}$. The corrected pressure is $q = (100\,\text{Pa/V})(0.54\,\text{V}) = 54\,\text{Pa}$, so $U = \sqrt{2q/\rho} \approx 9.49\,\text{m/s}$. **Check the threshold.** At $10.0\,\text{m/s}$, $q_* = \tfrac12 \rho U_*^2 = 60\,\text{Pa}$. The minimum reading is $V_* = V_0 + q_*/S = 0.86\,\text{V}$. **Common mistake.** Using the old zero gives $60\,\text{Pa}$ and exactly $10.0\,\text{m/s}$. You would accept a run that falls short.

[Continue to no-notes recall](L3_Study_Report.html#no-notes-recall).
