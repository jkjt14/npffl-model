// Blend used until a game's player lines are bought: Sleeper's projected stats, the expert rank and Vegas.
// Fit on 2023-26. It predicts better than rank and Vegas alone (correlation .438 against .421) and is never used once lines are in.
export default {"stat+second+di": {"QB": [3.8335, 0.2948, 0.4301, 0.2067], "RB": [-0.0438, 0.7616, 0.2717, 0.1153], "WR": [0.1446, 0.4184, 0.5792, 0.0359], "TE": [0.5502, 0.3364, 0.6235, 0.0584]}, "stat+di": {"QB": [5.337, 0.6095, 0.3128], "RB": [0.3326, 0.9968, 0.0945], "WR": [0.4437, 0.9492, 0.0301], "TE": [1.0093, 0.8892, 0.0504]}};
