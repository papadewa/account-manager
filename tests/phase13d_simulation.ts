// tests/phase13d_simulation.ts
// Deterministic financial simulation for Phase 13D Pricing & Unit Economics Audit

interface PricingPlan {
  monthly: number;
  yearly: number;
  lifetime: number;
}

interface FeeModel {
  percent: number; // e.g. 0.015 (1.5%)
  fixed: number;   // e.g. 1000 IDR
  payoutAlloc: number; // e.g. 100 IDR
}

const feeModel: FeeModel = {
  percent: 0.015,
  fixed: 1000,
  payoutAlloc: 100,
};

function calcNet(gross: number, fee: FeeModel): number {
  const transactionFee = gross * fee.percent + fee.fixed + fee.payoutAlloc;
  return gross - transactionFee;
}

const scenarios: Record<string, PricingPlan> = {
  competitor: {
    monthly: 25000,
    yearly: 99000,
    lifetime: 149000,
  },
  scenarioA_min: {
    monthly: 25000,
    yearly: 129000,
    lifetime: 199000,
  },
  scenarioA_max: {
    monthly: 29000,
    yearly: 149000,
    lifetime: 249000,
  },
  scenarioB_min: {
    monthly: 29000,
    yearly: 159000,
    lifetime: 249000,
  },
  scenarioB_mid: {
    monthly: 35000,
    yearly: 189000,
    lifetime: 299000,
  },
  scenarioC_light_premium: {
    monthly: 39000,
    yearly: 229000,
    lifetime: 349000,
  },
};

console.log("=== 1. UNIT ECONOMICS SUMMARY ===");
for (const [key, plan] of Object.entries(scenarios)) {
  const mNet = calcNet(plan.monthly, feeModel);
  const yNet = calcNet(plan.yearly, feeModel);
  const lNet = calcNet(plan.lifetime, feeModel);

  const yearlyDiscountPercent = (1 - plan.yearly / (plan.monthly * 12)) * 100;
  const lifetimeMultiple = plan.lifetime / plan.yearly;
  const lifetimeMonthlyMultiple = plan.lifetime / plan.monthly;

  console.log(`\nScenario [${key}]:`);
  console.log(`  Monthly:  Gross=Rp${plan.monthly.toLocaleString()} | Net=Rp${mNet.toLocaleString()} (${((mNet/plan.monthly)*100).toFixed(1)}%)`);
  console.log(`  Yearly:   Gross=Rp${plan.yearly.toLocaleString()} | Net=Rp${yNet.toLocaleString()} (${((yNet/plan.yearly)*100).toFixed(1)}%) | Disc vs 12xM=${yearlyDiscountPercent.toFixed(1)}% | Eff/mo=Rp${Math.round(plan.yearly/12).toLocaleString()}`);
  console.log(`  Lifetime: Gross=Rp${plan.lifetime.toLocaleString()} | Net=Rp${lNet.toLocaleString()} (${((lNet/plan.lifetime)*100).toFixed(1)}%) | Multiple=${lifetimeMultiple.toFixed(2)}x Yearly (${lifetimeMonthlyMultiple.toFixed(1)}x Monthly)`);
}

// 2. MIX & CANNIBALIZATION SIMULATION
// Mix A: 50% M, 35% Y, 15% L
// Mix B: 30% M, 40% Y, 30% L
// Mix C: 15% M, 25% Y, 60% L

interface Mix {
  name: string;
  m: number;
  y: number;
  l: number;
}

const mixes: Mix[] = [
  { name: "Mix A (50% M, 35% Y, 15% L)", m: 0.50, y: 0.35, l: 0.15 },
  { name: "Mix B (30% M, 40% Y, 30% L)", m: 0.30, y: 0.40, l: 0.30 },
  { name: "Mix C (15% M, 25% Y, 60% L - Lifetime Heavy)", m: 0.15, y: 0.25, l: 0.60 },
];

console.log("\n=== 2. COHORT SIMULATION (100, 500, 1000 PAID USERS) ===");
const cohortSizes = [100, 500, 1000];
const testedScenarios = ["scenarioA_max", "scenarioB_mid", "scenarioC_light_premium"];

for (const sKey of testedScenarios) {
  const plan = scenarios[sKey];
  console.log(`\n-------------------------------------------------------------`);
  console.log(`SCENARIO: ${sKey} (M: ${plan.monthly}, Y: ${plan.yearly}, L: ${plan.lifetime})`);
  console.log(`-------------------------------------------------------------`);

  for (const mix of mixes) {
    console.log(`\n  * ${mix.name}:`);
    for (const n of cohortSizes) {
      const numM = n * mix.m;
      const numY = n * mix.y;
      const numL = n * mix.l;

      // Year 1 cash gross (assuming Monthly users average 6 months retention in year 1)
      const avgMonthsY1 = 6; 
      const grossM = numM * plan.monthly * avgMonthsY1;
      const grossY = numY * plan.yearly;
      const grossL = numL * plan.lifetime;
      const totalGross = grossM + grossY + grossL;

      const netM = numM * calcNet(plan.monthly, feeModel) * avgMonthsY1;
      const netY = numY * calcNet(plan.yearly, feeModel);
      const netL = numL * calcNet(plan.lifetime, feeModel);
      const totalNet = netM + netY + netL;

      console.log(`    Cohort ${n} users: Gross=Rp${totalGross.toLocaleString()} | Net Contrib=Rp${totalNet.toLocaleString()} | Avg Net/User=Rp${Math.round(totalNet/n).toLocaleString()}`);
    }
  }
}

// 3. 3-YEAR DETERMINISTIC REVENUE MODEL
// Assume 300 new paid customers / year
// Monthly churn: 10%/month (approx 30% annual retention)
// Yearly renewal: 60%
// Lifetime: 0% renewal (already paid)
console.log("\n=== 3. 3-YEAR DETAILED PROJECTION (300 new paid users/year) ===");
const newUsersPerYear = 300;
const monthlyRenewalY2 = 0.30; // 30% of monthly base renews into year 2
const yearlyRenewalY2 = 0.60;  // 60% of yearly base renews into year 2

for (const sKey of ["scenarioA_max", "scenarioB_mid", "scenarioC_light_premium"]) {
  const plan = scenarios[sKey];
  console.log(`\n--- 3-Year Projection for [${sKey}] ---`);
  for (const mix of mixes) {
    // Year 1
    const nM1 = newUsersPerYear * mix.m;
    const nY1 = newUsersPerYear * mix.y;
    const nL1 = newUsersPerYear * mix.l;
    const y1Rev = (nM1 * plan.monthly * 6) + (nY1 * plan.yearly) + (nL1 * plan.lifetime);

    // Year 2:
    // New cohort (300) + Renewals from Cohort 1
    const y1RenewalsRev = (nM1 * monthlyRenewalY2 * plan.monthly * 12) + (nY1 * yearlyRenewalY2 * plan.yearly);
    const y2NewRev = (nM1 * plan.monthly * 6) + (nY1 * plan.yearly) + (nL1 * plan.lifetime);
    const y2Rev = y1RenewalsRev + y2NewRev;

    // Year 3:
    // New cohort (300) + Renewals from Cohort 2 + Renewals from Cohort 1 (decayed)
    const y2RenewalsRev = (nM1 * monthlyRenewalY2 * plan.monthly * 12) + (nY1 * yearlyRenewalY2 * plan.yearly);
    const y1DecayedRenewals = (nM1 * Math.pow(monthlyRenewalY2, 2) * plan.monthly * 12) + (nY1 * Math.pow(yearlyRenewalY2, 2) * plan.yearly);
    const y3Rev = y2NewRev + y2RenewalsRev + y1DecayedRenewals;

    const cumulative3Y = y1Rev + y2Rev + y3Rev;
    console.log(`  ${mix.name}:`);
    console.log(`    Y1: Rp${Math.round(y1Rev).toLocaleString()} | Y2: Rp${Math.round(y2Rev).toLocaleString()} | Y3: Rp${Math.round(y3Rev).toLocaleString()} | 3Y Total: Rp${Math.round(cumulative3Y).toLocaleString()}`);
  }
}

// 4. BREAK-EVEN ANALYSIS
// Fixed Cost Assumptions:
// Base Infra: VPS (Rp100k) + Domain (Rp20k) + CDN/Storage (Rp30k) = Rp150,000/month (~$10/mo)
// Full Production: Base Infra + Supabase Pro ($25/mo = Rp400k) + Windows Code Signing (Rp250k/mo) + TokoTelegram VIP (Rp100k) = Rp900,000/month
console.log("\n=== 4. BREAK-EVEN TARGETS ===");
const fixedInfraLow = 150000;  // Rp 150.000 / month
const fixedFullProd = 900000;  // Rp 900.000 / month

for (const sKey of ["scenarioA_max", "scenarioB_mid", "scenarioC_light_premium"]) {
  const plan = scenarios[sKey];
  const mNet = calcNet(plan.monthly, feeModel);
  const yNet = calcNet(plan.yearly, feeModel) / 12; // monthly amortized

  console.log(`\nPlan: ${sKey}`);
  console.log(`  Low Infra (Rp150k/mo):`);
  console.log(`    Via Monthly: ${Math.ceil(fixedInfraLow / mNet)} active monthly users/mo`);
  console.log(`    Via Yearly:  ${Math.ceil(fixedInfraLow * 12 / calcNet(plan.yearly, feeModel))} yearly sales/year (${(fixedInfraLow * 12 / calcNet(plan.yearly, feeModel)).toFixed(1)} sales)`);
  console.log(`    Via Lifetime: ${Math.ceil(fixedInfraLow * 12 / calcNet(plan.lifetime, feeModel))} lifetime sales/year to cover 1 yr infra`);

  console.log(`  Full Production (Rp900k/mo):`);
  console.log(`    Via Monthly: ${Math.ceil(fixedFullProd / mNet)} active monthly users/mo`);
  console.log(`    Via Yearly:  ${Math.ceil(fixedFullProd * 12 / calcNet(plan.yearly, feeModel))} yearly sales/year (${(fixedFullProd * 12 / calcNet(plan.yearly, feeModel)).toFixed(1)} sales)`);
  console.log(`    Via Lifetime: ${Math.ceil(fixedFullProd * 12 / calcNet(plan.lifetime, feeModel))} lifetime sales/year`);
}

// 5. LIFETIME MULTIPLE MATRIX
console.log("\n=== 5. LIFETIME MULTIPLE SENSITIVITY (Using Scenario B Yearly = Rp189.000) ===");
const baseYearly = 189000;
const multiples = [1.25, 1.5, 1.75, 2.0, 2.5, 3.0];
for (const mult of multiples) {
  const ltPrice = Math.round(baseYearly * mult / 1000) * 1000;
  const ltNet = calcNet(ltPrice, feeModel);
  console.log(`  Multiple ${mult.toFixed(2)}x: Price=Rp${ltPrice.toLocaleString()} | Net=Rp${ltNet.toLocaleString()} | Equivalent to ${(ltPrice / 35000).toFixed(1)} months of Monthly`);
}
