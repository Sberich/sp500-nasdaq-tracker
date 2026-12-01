/**
 * AlphaZone Technical Indicators, Non-Repainting Multi-Signal Reversal Detector,
 * and 10-Bar Historical Backtest (ported from 2B1M Engine for vanilla JS frontend).
 * Exposes window.AlphaZoneTechnicals.
 */
(function (global) {
    'use strict';

    function parseChartBars(rawPoints) {
        if (!Array.isArray(rawPoints)) return [];
        const seen = new Set();
        const out = [];
        for (let i = 0; i < rawPoints.length; i++) {
            const p = rawPoints[i];
            if (!p) continue;
            const t = Number(p.ts);
            const c = Number(p.close);
            if (!Number.isFinite(t) || !Number.isFinite(c) || c <= 0) continue;
            if (seen.has(t)) continue;
            seen.add(t);

            const oRaw = p.open != null ? Number(p.open) : c;
            const o = Number.isFinite(oRaw) && oRaw > 0 ? oRaw : c;
            const hRaw = p.high != null ? Number(p.high) : Math.max(o, c);
            const lRaw = p.low != null ? Number(p.low) : Math.min(o, c);
            const h = Number.isFinite(hRaw) ? Math.max(hRaw, o, c) : Math.max(o, c);
            const l = Number.isFinite(lRaw) ? Math.min(lRaw, o, c) : Math.min(o, c);
            const v = Number.isFinite(Number(p.volume)) && Number(p.volume) > 0 ? Number(p.volume) : 0;

            out.push({
                time: t,
                open: +o.toFixed(2),
                high: +h.toFixed(2),
                low: +l.toFixed(2),
                close: +c.toFixed(2),
                volume: Math.round(v),
                label: p.label || ''
            });
        }
        out.sort((a, b) => a.time - b.time);
        return out;
    }

    function calcSMASeries(bars, period) {
        if (!Array.isArray(bars) || bars.length < period) return { line: [], byIdx: [] };
        const result = [];
        const byIdx = new Array(bars.length).fill(null);
        let sum = 0;
        for (let i = 0; i < bars.length; i++) {
            sum += bars[i].close;
            if (i >= period) sum -= bars[i - period].close;
            if (i >= period - 1) {
                const val = sum / period;
                byIdx[i] = val;
                result.push({ time: bars[i].time, value: +val.toFixed(2) });
            }
        }
        return { line: result, byIdx: byIdx };
    }

    function detectWeinsteinStage(bars, range) {
        if (!Array.isArray(bars) || bars.length < 36) return null;
        const isWeekly = range === '1W';
        const isDaily = range === '1D';
        if (!isWeekly && !isDaily) return null;

        const period = isWeekly ? 30 : 150;
        const slopeStep = isWeekly ? 4 : 20; // 4 weeks or ~20 trading days
        if (bars.length < period + slopeStep * 2) return null;

        const sma = calcSMASeries(bars, period);
        // Evaluate on latest closed bar (bars.length - 2) or latest bar if short
        const idx = bars.length >= period + slopeStep + 2 ? bars.length - 2 : bars.length - 1;
        const maNow = sma.byIdx[idx];
        const maPrev = sma.byIdx[idx - slopeStep];
        const maPrev2 = idx >= slopeStep * 2 ? sma.byIdx[idx - slopeStep * 2] : maPrev;
        if (!maNow || !maPrev) return null;

        const refPrice = bars[bars.length - 1].close;
        const slopePct = ((maNow - maPrev) / maPrev) * 100;
        const prevSlopePct = maPrev2 > 0 ? ((maPrev - maPrev2) / maPrev2) * 100 : slopePct;
        const pctFromMa = ((refPrice - maNow) / maNow) * 100;

        let avgVol10 = 0;
        const vStart = Math.max(0, idx - 10);
        for (let k = vStart; k < idx; k++) avgVol10 += bars[k].volume;
        avgVol10 /= Math.max(1, idx - vStart);
        const volRatio = avgVol10 > 0 ? +(bars[idx].volume / avgVol10).toFixed(2) : 1;

        let prev10High = 0;
        for (let k = vStart; k < idx; k++) {
            if (bars[k].high > prev10High) prev10High = bars[k].high;
        }

        let stage = 1;
        let slopeDir = 'flat';
        if (slopePct > 0.4) slopeDir = 'up';
        else if (slopePct < -0.4) slopeDir = 'down';

        const maLabel = isWeekly ? 'MA30W' : 'MA150D';
        let label = 'Stage 1 · สร้างฐาน';
        let advice = 'ราคาเริ่มแกว่งออกข้างใกล้ ' + maLabel + ' รอดูการทะลุกรอบพร้อมวอลุ่ม';

        if (refPrice > maNow && slopePct > 0.4) {
            stage = 2;
            const isBreakout = prev10High > 0 && refPrice >= prev10High * 0.99 && volRatio >= 1.2;
            label = isBreakout ? 'Stage 2 · เบรกขาขึ้น ↗' : 'Stage 2 · ขาขึ้นหลัก ↗';
            advice = isBreakout
                ? 'ทะลุกรอบเหนือเส้น ' + maLabel + ' ชี้ขึ้นพร้อมวอลุ่มหนุน (จังหวะเด่นของ Weinstein)'
                : 'ยืนเหนือเส้น ' + maLabel + ' ที่ชี้ขึ้น — ย่อแตะแนวรับ S1–S3 ได้เปรียบในการสะสม';
        } else if (refPrice < maNow && slopePct < -0.4) {
            stage = 4;
            label = 'Stage 4 · ขาลง ↘';
            advice = 'ราคาอยู่ใต้เส้น ' + maLabel + ' ที่กำลังชี้ลง — ระวังการรีบถัวหนัก ควรรอฐานหยุดไหล (Stage 1)';
        } else if (refPrice > maNow * 1.015 || (prevSlopePct > 0.4 && refPrice >= maNow * 0.96)) {
            stage = 3;
            label = 'Stage 3 · ช่วงยอด →';
            advice = 'เส้น ' + maLabel + ' เริ่มชะลอ/แบนลงหลังขึ้นมานาน ระวังแรงขายกระจายของ';
        }

        return {
            stage: stage,
            label: label,
            slopeDir: slopeDir,
            maLabel: maLabel,
            maVal: +maNow.toFixed(2),
            pctFromMa: +pctFromMa.toFixed(2),
            slopePct: +slopePct.toFixed(2),
            volRatio: volRatio,
            advice: advice,
            maLine: isWeekly ? sma.line : []
        };
    }

    function calcEMASeries(bars, period) {
        if (!Array.isArray(bars) || bars.length < period) return { line: [], byIdx: [] };
        const k = 2 / (period + 1);
        let ema = 0;
        for (let i = 0; i < period; i++) ema += bars[i].close;
        ema /= period;
        const result = [{ time: bars[period - 1].time, value: +ema.toFixed(2) }];
        const byIdx = new Array(bars.length).fill(null);
        byIdx[period - 1] = ema;
        for (let i = period; i < bars.length; i++) {
            ema = bars[i].close * k + ema * (1 - k);
            byIdx[i] = ema;
            result.push({ time: bars[i].time, value: +ema.toFixed(2) });
        }
        return { line: result, byIdx: byIdx };
    }

    function calcVolumeProfile(bars, numBins) {
        const binsCount = numBins || 24;
        if (!Array.isArray(bars) || bars.length < 10) return null;
        let minLow = Infinity;
        let maxHigh = -Infinity;
        let totalVol = 0;
        for (let i = 0; i < bars.length; i++) {
            const b = bars[i];
            if (b.low < minLow) minLow = b.low;
            if (b.high > maxHigh) maxHigh = b.high;
            totalVol += Number(b.volume) || 0;
        }
        if (!Number.isFinite(minLow) || !Number.isFinite(maxHigh) || maxHigh <= minLow || totalVol <= 0) {
            return null;
        }
        const step = (maxHigh - minLow) / binsCount;
        const bins = new Array(binsCount).fill(0);
        for (let i = 0; i < bars.length; i++) {
            const b = bars[i];
            const v = Number(b.volume) || 0;
            if (v <= 0) continue;
            const tp = (b.high + b.low + b.close) / 3;
            const idx = Math.min(binsCount - 1, Math.max(0, Math.floor((tp - minLow) / step)));
            bins[idx] += v;
        }
        let pocIdx = 0;
        for (let j = 1; j < binsCount; j++) {
            if (bins[j] > bins[pocIdx]) pocIdx = j;
        }
        const poc = +(minLow + (pocIdx + 0.5) * step).toFixed(2);
        // Expand Value Area around POC until covering >= 70% of total volume
        let vaVol = bins[pocIdx];
        let loIdx = pocIdx;
        let hiIdx = pocIdx;
        while (vaVol / totalVol < 0.7 && (loIdx > 0 || hiIdx < binsCount - 1)) {
            const leftV = loIdx > 0 ? bins[loIdx - 1] : -1;
            const rightV = hiIdx < binsCount - 1 ? bins[hiIdx + 1] : -1;
            if (rightV >= leftV) {
                hiIdx++;
                vaVol += Math.max(0, rightV);
            } else {
                loIdx--;
                vaVol += Math.max(0, leftV);
            }
        }
        const val = +(minLow + loIdx * step).toFixed(2);
        const vah = +(minLow + (hiIdx + 1) * step).toFixed(2);
        const lastClose = bars[bars.length - 1].close;
        const pctFromPoc = +(((lastClose - poc) / poc) * 100).toFixed(2);
        return { poc: poc, val: val, vah: vah, pctFromPoc: pctFromPoc };
    }

    function calcFibLevels(bars) {
        if (!Array.isArray(bars) || bars.length < 15) return null;
        const slice = bars.slice(-Math.min(bars.length, 90));
        let hi = -Infinity;
        let lo = Infinity;
        let hiIdx = 0;
        let loIdx = 0;
        for (let i = 0; i < slice.length; i++) {
            if (slice[i].high > hi) { hi = slice[i].high; hiIdx = i; }
            if (slice[i].low < lo) { lo = slice[i].low; loIdx = i; }
        }
        const range = hi - lo;
        if (!Number.isFinite(range) || range <= 0) return null;
        const isUp = loIdx <= hiIdx;
        const ratios = [0.236, 0.382, 0.5, 0.618, 0.786, 1.272, 1.618];
        const levels = ratios.map(function (r) {
            let price;
            if (isUp) {
                price = r <= 1 ? (hi - r * range) : (lo + r * range);
            } else {
                price = r <= 1 ? (lo + r * range) : (hi - r * range);
            }
            return {
                ratio: r,
                label: 'Fib ' + (r * 100).toFixed(1).replace(/\.0$/, '') + '%',
                price: +price.toFixed(2),
                isExt: r > 1
            };
        }).filter(function (l) { return l.price > 0; });

        const lastClose = bars[bars.length - 1].close;
        const posPct = +(((lastClose - lo) / range) * 100).toFixed(1);
        return {
            high: +hi.toFixed(2),
            low: +lo.toFixed(2),
            isUp: isUp,
            posPct: posPct,
            levels: levels
        };
    }

    function calcAVWAPSeries(bars, anchorIdx) {
        if (!Array.isArray(bars) || !bars.length) return [];
        const start = Math.max(0, Math.min(bars.length - 1, Number(anchorIdx) || 0));
        let cumPV = 0;
        let cumV = 0;
        const out = [];
        for (let i = start; i < bars.length; i++) {
            const b = bars[i];
            const tp = (b.high + b.low + b.close) / 3;
            const vol = Number(b.volume) > 0 ? Number(b.volume) : 0;
            if (vol > 0) {
                cumPV += tp * vol;
                cumV += vol;
            }
            const val = cumV > 0 ? cumPV / cumV : tp;
            out.push({ time: b.time, value: +val.toFixed(2) });
        }
        return out;
    }

    function calcMACDSeries(bars, fastP, slowP, sigP) {
        const fast = fastP || 12;
        const slow = slowP || 26;
        const sig = sigP || 9;
        if (!Array.isArray(bars) || bars.length < slow + sig) return null;

        const emaFast = calcEMASeries(bars, fast).byIdx;
        const emaSlow = calcEMASeries(bars, slow).byIdx;
        const macdRaw = new Array(bars.length).fill(null);
        const macdBars = [];
        for (let i = 0; i < bars.length; i++) {
            if (emaFast[i] != null && emaSlow[i] != null) {
                const m = emaFast[i] - emaSlow[i];
                macdRaw[i] = m;
                macdBars.push({ idx: i, time: bars[i].time, close: m });
            }
        }
        if (macdBars.length < sig + 2) return null;

        const k = 2 / (sig + 1);
        let sEma = 0;
        for (let i = 0; i < sig; i++) sEma += macdBars[i].close;
        sEma /= sig;
        const sigByIdx = new Array(bars.length).fill(null);
        sigByIdx[macdBars[sig - 1].idx] = sEma;
        for (let i = sig; i < macdBars.length; i++) {
            sEma = macdBars[i].close * k + sEma * (1 - k);
            sigByIdx[macdBars[i].idx] = sEma;
        }

        const evalIdx = bars.length >= slow + sig + 2 ? bars.length - 2 : bars.length - 1;
        const prevIdx = Math.max(0, evalIdx - 1);
        const curM = macdRaw[evalIdx];
        const curS = sigByIdx[evalIdx];
        const prevM = macdRaw[prevIdx];
        const prevS = sigByIdx[prevIdx];
        if (curM == null || curS == null) return null;

        const hist = curM - curS;
        const prevHist = (prevM != null && prevS != null) ? (prevM - prevS) : hist;
        let state = hist >= 0 ? 'bull' : 'bear';
        let label = hist >= 0 ? 'MACD ขาขึ้น' : 'MACD อ่อนตัว';
        if (prevHist <= 0 && hist > 0) {
            state = 'cross_up';
            label = 'MACD ตัดขึ้น ↗';
        } else if (prevHist >= 0 && hist < 0) {
            state = 'cross_down';
            label = 'MACD ตัดลง ↘';
        } else if (hist >= 0 && hist > prevHist) {
            label = 'MACD เร่งขึ้น ↑';
        } else if (hist < 0 && hist < prevHist) {
            label = 'MACD กดดัน ↓';
        }

        return {
            macd: +curM.toFixed(2),
            signal: +curS.toFixed(2),
            hist: +hist.toFixed(2),
            state: state,
            label: label
        };
    }

    function calcRSISeries(bars, period) {
        const p = period || 14;
        const byIdx = new Array(bars ? bars.length : 0).fill(null);
        if (!Array.isArray(bars) || bars.length < p + 1) return byIdx;

        let avgG = 0;
        let avgL = 0;
        for (let i = 1; i <= p; i++) {
            const d = bars[i].close - bars[i - 1].close;
            if (d > 0) avgG += d;
            else avgL -= d;
        }
        avgG /= p;
        avgL /= p;
        byIdx[p] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);

        for (let i = p + 1; i < bars.length; i++) {
            const d = bars[i].close - bars[i - 1].close;
            avgG = (avgG * (p - 1) + (d > 0 ? d : 0)) / p;
            avgL = (avgL * (p - 1) + (d < 0 ? -d : 0)) / p;
            byIdx[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
        }
        return byIdx;
    }

    function calcATRSeries(bars, period) {
        const p = period || 14;
        const byIdx = new Array(bars ? bars.length : 0).fill(null);
        if (!Array.isArray(bars) || bars.length <= p) return byIdx;

        const trs = new Array(bars.length).fill(0);
        for (let i = 1; i < bars.length; i++) {
            const b = bars[i];
            const prev = bars[i - 1];
            trs[i] = Math.max(b.high - b.low, Math.abs(b.high - prev.close), Math.abs(b.low - prev.close));
        }
        let atr = 0;
        for (let i = 1; i <= p; i++) atr += trs[i];
        atr /= p;
        byIdx[p] = atr;
        for (let i = p + 1; i < bars.length; i++) {
            atr = (atr * (p - 1) + trs[i]) / p;
            byIdx[i] = atr;
        }
        return byIdx;
    }

    function isBullishPattern(bars, i) {
        if (i < 2) return '';
        const b0 = bars[i];
        const b1 = bars[i - 1];
        const b2 = bars[i - 2];
        const body0 = Math.abs(b0.close - b0.open);
        const range0 = Math.max(0.0001, b0.high - b0.low);
        const lowerWick0 = Math.min(b0.open, b0.close) - b0.low;
        const upperWick0 = b0.high - Math.max(b0.open, b0.close);

        if (b0.close > b0.open && lowerWick0 >= body0 * 2 && upperWick0 <= body0 * 0.6 && body0 / range0 < 0.4) {
            return 'Hammer';
        }
        if (b1.close < b1.open && b0.close > b0.open && b0.open <= b1.close && b0.close >= b1.open && body0 > Math.abs(b1.close - b1.open)) {
            return 'Bullish Engulfing';
        }
        const body2 = b2.open - b2.close;
        const body1 = Math.abs(b1.close - b1.open);
        if (body2 > 0 && body1 < body2 * 0.4 && b0.close > b0.open && b0.close > (b2.open + b2.close) / 2) {
            return 'Morning Star';
        }
        return '';
    }

    function isBearishPattern(bars, i) {
        if (i < 2) return '';
        const b0 = bars[i];
        const b1 = bars[i - 1];
        const body0 = Math.abs(b0.close - b0.open);
        const range0 = Math.max(0.0001, b0.high - b0.low);
        const lowerWick0 = Math.min(b0.open, b0.close) - b0.low;
        const upperWick0 = b0.high - Math.max(b0.open, b0.close);

        if (b0.close < b0.open && upperWick0 >= body0 * 2 && lowerWick0 <= body0 * 0.6 && body0 / range0 < 0.4) {
            return 'Shooting Star';
        }
        if (b1.close > b1.open && b0.close < b0.open && b0.open >= b1.close && b0.close <= b1.open && body0 > Math.abs(b1.close - b1.open)) {
            return 'Bearish Engulfing';
        }
        return '';
    }

    function analyzeTechnicalSignals(bars, supports, resists, range) {
        const empty = {
            ema20: { line: [], byIdx: [] },
            ema50: { line: [], byIdx: [] },
            ema200: { line: [], byIdx: [] },
            rsiByIdx: [],
            atrByIdx: [],
            markers: [],
            recentSignals: [],
            weinstein: null,
            ma30wLine: [],
            volumeProfile: null,
            fib: null,
            macd: null,
            backtest: { count: 0, winCount: 0, winRatePct: 0, avg10dPct: 0 }
        };
        if (!Array.isArray(bars) || bars.length < 30) return empty;

        const ema20 = calcEMASeries(bars, 20);
        const ema50 = calcEMASeries(bars, 50);
        const ema200 = calcEMASeries(bars, 200);
        const rsiByIdx = calcRSISeries(bars, 14);
        const atrByIdx = calcATRSeries(bars, 14);

        const validSupports = (Array.isArray(supports) ? supports : []).filter(function (n) { return Number.isFinite(n) && n > 0; });
        const validResists = (Array.isArray(resists) ? resists : []).filter(function (n) { return Number.isFinite(n) && n > 0; });

        const pivotLows = [];
        const pivotHighs = [];
        const markers = [];
        const bullishSignals = [];
        const recentSignals = [];
        let lastMarkerIdx = -10;

        // Strictly use closed bars (0..bars.length - 2) so forming bar never causes signal repaint
        const lastClosedIdx = bars.length - 2;

        for (let i = 22; i <= lastClosedIdx; i++) {
            const pIdx = i - 2;
            if (pIdx >= 2 && rsiByIdx[pIdx] != null) {
                const isSwingLow =
                    bars[pIdx].low <= bars[pIdx - 1].low &&
                    bars[pIdx].low <= bars[pIdx - 2].low &&
                    bars[pIdx].low <= bars[pIdx + 1].low &&
                    bars[pIdx].low <= bars[pIdx + 2].low;
                if (isSwingLow) {
                    pivotLows.push({ idx: pIdx, price: bars[pIdx].low, rsi: rsiByIdx[pIdx] });
                }
                const isSwingHigh =
                    bars[pIdx].high >= bars[pIdx - 1].high &&
                    bars[pIdx].high >= bars[pIdx - 2].high &&
                    bars[pIdx].high >= bars[pIdx + 1].high &&
                    bars[pIdx].high >= bars[pIdx + 2].high;
                if (isSwingHigh) {
                    pivotHighs.push({ idx: pIdx, price: bars[pIdx].high, rsi: rsiByIdx[pIdx] });
                }
            }

            const atr = atrByIdx[i] || bars[i].close * 0.025;
            const rsi = rsiByIdx[i];
            const prevRsi = rsiByIdx[i - 1];
            let avgVol20 = 0;
            for (let k = i - 19; k <= i; k++) avgVol20 += bars[k].volume;
            avgVol20 /= 20;

            let bullScore = 0;
            const bullReasons = [];
            const nearSupport = validSupports.some(function (s) {
                return bars[i].low <= s + atr && bars[i].close >= s - atr * 0.5;
            });
            if (nearSupport) {
                bullScore += 2;
                bullReasons.push('ใกล้แนวรับ (≤1 ATR)');
            }
            if (pivotLows.length >= 2) {
                const last = pivotLows[pivotLows.length - 1];
                const prev = pivotLows[pivotLows.length - 2];
                if (i - last.idx <= 6 && last.idx - prev.idx >= 5 && last.price < prev.price && last.rsi > prev.rsi + 1.5) {
                    bullScore += 2;
                    bullReasons.push('RSI Bullish Divergence');
                }
            }
            if (rsi != null && prevRsi != null && rsi < 38 && rsi > prevRsi) {
                bullScore += 1;
                bullReasons.push('RSI ต่ำ (' + rsi.toFixed(1) + ') หันขึ้น');
            }
            const bullPat = isBullishPattern(bars, i);
            if (bullPat) {
                bullScore += 1;
                bullReasons.push(bullPat);
            }
            if (avgVol20 > 0 && bars[i].volume > avgVol20 * 1.2) {
                bullScore += 1;
                bullReasons.push('Volume สูงกว่าค่าเฉลี่ย');
            }
            if (ema20.byIdx[i] != null && bars[i].close > ema20.byIdx[i]) {
                bullScore += 1;
                bullReasons.push('ปิดเหนือ EMA20');
            }

            let bearScore = 0;
            const bearReasons = [];
            const nearResist = validResists.some(function (r) {
                return bars[i].high >= r - atr && bars[i].close <= r + atr * 0.5;
            });
            if (nearResist) {
                bearScore += 2;
                bearReasons.push('ชนโซนแนวต้าน (≤1 ATR)');
            }
            if (pivotHighs.length >= 2) {
                const last = pivotHighs[pivotHighs.length - 1];
                const prev = pivotHighs[pivotHighs.length - 2];
                if (i - last.idx <= 6 && last.idx - prev.idx >= 5 && last.price > prev.price && last.rsi < prev.rsi - 1.5) {
                    bearScore += 2;
                    bearReasons.push('RSI Bearish Divergence');
                }
            }
            if (rsi != null && prevRsi != null && rsi > 65 && rsi < prevRsi) {
                bearScore += 1;
                bearReasons.push('RSI สูง (' + rsi.toFixed(1) + ') หักลง');
            }
            const bearPat = isBearishPattern(bars, i);
            if (bearPat) {
                bearScore += 1;
                bearReasons.push(bearPat);
            }
            if (avgVol20 > 0 && bars[i].volume > avgVol20 * 1.2) {
                bearScore += 1;
                bearReasons.push('Volume ขายสูงกว่าค่าเฉลี่ย');
            }
            if (ema20.byIdx[i] != null && bars[i].close < ema20.byIdx[i]) {
                bearScore += 1;
                bearReasons.push('ปิดต่ำกว่า EMA20');
            }

            if (bullScore >= 4 && bullScore >= bearScore && i - lastMarkerIdx >= 4) {
                lastMarkerIdx = i;
                markers.push({
                    time: bars[i].time,
                    position: 'belowBar',
                    color: '#10b981',
                    shape: 'arrowUp',
                    text: '▲' + bullScore
                });
                const bullEntry = { idx: i, time: bars[i].time, label: bars[i].label, close: bars[i].close, score: bullScore, reasons: bullReasons };
                bullishSignals.push(bullEntry);
                recentSignals.push({ type: 'bull', time: bars[i].time, label: bars[i].label, close: bars[i].close, score: bullScore, reasons: bullReasons });
            } else if (bearScore >= 4 && bearScore > bullScore && i - lastMarkerIdx >= 4) {
                lastMarkerIdx = i;
                markers.push({
                    time: bars[i].time,
                    position: 'aboveBar',
                    color: '#f43f5e',
                    shape: 'arrowDown',
                    text: '▼' + bearScore
                });
                recentSignals.push({ type: 'bear', time: bars[i].time, label: bars[i].label, close: bars[i].close, score: bearScore, reasons: bearReasons });
            }
        }

        let evalCount = 0;
        let winCount = 0;
        let sumRet = 0;
        for (let s = 0; s < bullishSignals.length; s++) {
            const sig = bullishSignals[s];
            if (sig.idx + 10 < bars.length) {
                const fwdRetPct = ((bars[sig.idx + 10].close - sig.close) / sig.close) * 100;
                evalCount++;
                sumRet += fwdRetPct;
                if (fwdRetPct > 0) winCount++;
            }
        }

        const weinstein = detectWeinsteinStage(bars, range);
        const volumeProfile = calcVolumeProfile(bars, 24);
        const fib = calcFibLevels(bars);
        const macd = calcMACDSeries(bars, 12, 26, 9);

        return {
            ema20: ema20,
            ema50: ema50,
            ema200: ema200,
            rsiByIdx: rsiByIdx,
            atrByIdx: atrByIdx,
            markers: markers,
            recentSignals: recentSignals.slice(-6).reverse(),
            weinstein: weinstein,
            ma30wLine: weinstein && Array.isArray(weinstein.maLine) ? weinstein.maLine : [],
            volumeProfile: volumeProfile,
            fib: fib,
            macd: macd,
            backtest: {
                count: evalCount,
                winCount: winCount,
                winRatePct: evalCount > 0 ? (winCount / evalCount) * 100 : 0,
                avg10dPct: evalCount > 0 ? sumRet / evalCount : 0
            }
        };
    }

    const STAGE_GUIDE = [
        {
            stage: 1,
            title: 'Stage 1 · สร้างฐาน (Basing / Accumulation)',
            short: 'ออกข้าง • เส้น MA30W เริ่มแบน (→)',
            meaning: 'หลังลงมานาน แรงขายเริ่มหมด ราคาซึมออกข้างในกรอบแคบ เส้นค่าเฉลี่ย 30 สัปดาห์ (หรือ MA150D) หยุดไหลลงและเริ่มนอนราบ',
            strategy: 'ใจเย็น ยังไม่ต้องรีบ — เฝ้าสังเกตและรอสัญญาณทะลุกรอบพร้อม Volume พุ่งเข้าสู่ Stage 2'
        },
        {
            stage: 2,
            title: 'Stage 2 · ขาขึ้นหลัก (Advancing ↗)',
            short: 'ราคาเหนือ MA30W ที่ชี้ขึ้น (↗)',
            meaning: 'จังหวะทำกำไรที่ดีที่สุด — ราคาเบรกกรอบสะสมขึ้นมายืนเหนือ MA30W ที่เริ่มหันหัวชี้ขึ้น โดยช่วงต้นรอบมักมี Volume เข้าหนุนชัด',
            strategy: 'เน้นถือรันเทรนด์ หรือรอจังหวะย่อลงแตะแนวรับ S1–S3 เพื่อทยอยสะสม'
        },
        {
            stage: 3,
            title: 'Stage 3 · ช่วงยอด / กระจายของ (Topping →)',
            short: 'แกว่งผันผวน • เส้น MA30W เริ่มชะลอ (→)',
            meaning: 'หลังวิ่งขึ้นมานาน ราคาเริ่มเหวี่ยงขึ้น–ลงแรงแบบออกข้าง เส้น MA30W หยุดชันและเริ่มแบนลง สะท้อนแรงซื้อเริ่มแผ่ว/มีการขายทำกำไร',
            strategy: 'ระวังการไล่ราคา — ทยอยล็อกกำไรตามแนวต้าน R1–R3 และเฝ้าระวังหากหลุดฐาน'
        },
        {
            stage: 4,
            title: 'Stage 4 · ขาลง (Declining ↘)',
            short: 'ราคาใต้ MA30W ที่ทิ่มหัวลง (↘)',
            meaning: 'ราคาหลุดฐานลงมาอยู่ใต้เส้น MA30W ที่กำลังเอียงลง เด้งขึ้นสั้นๆ มักติดต้านที่เส้น MA30W แล้วลงต่อ',
            strategy: 'หลีกเลี่ยงการรีบถัวหนักหรือรับมีด ควรรอให้หุ้นหยุดไหลและเริ่มสร้างฐาน Stage 1 ก่อน'
        }
    ];

    global.AlphaZoneTechnicals = {
        STAGE_GUIDE: STAGE_GUIDE,
        parseChartBars: parseChartBars,
        calcSMASeries: calcSMASeries,
        calcEMASeries: calcEMASeries,
        calcRSISeries: calcRSISeries,
        calcATRSeries: calcATRSeries,
        calcVolumeProfile: calcVolumeProfile,
        calcFibLevels: calcFibLevels,
        calcAVWAPSeries: calcAVWAPSeries,
        calcMACDSeries: calcMACDSeries,
        detectWeinsteinStage: detectWeinsteinStage,
        analyzeTechnicalSignals: analyzeTechnicalSignals
    };
})(window);
