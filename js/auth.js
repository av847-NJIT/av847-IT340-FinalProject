// Register and login (password step, then two-step verification with an authenticator app)
const message = document.getElementById("message");

function show(text, ok = false) {
    message.textContent = text;
    message.className = "form-message " + (ok ? "ok" : "error");
}

async function post(url, body) {
    const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return { res, json };
}

function initRegister() {
    const form = document.querySelector("form");
    form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(form));
        if (data.password !== data.confirm_password) return show("Passwords do not match.");
        try {
            const { res, json } = await post("/api/register", {
                username: data.username, email: data.email, password: data.password,
            });
            if (!res.ok) return show(json.error || "Something went wrong.");
            show("Account created! Redirecting to log in...", true);
            setTimeout(() => (location.href = "login.html"), 1200);
        } catch {
            show("Could not reach the server.");
        }
    });
}

function initLogin() {
    const loginForm = document.getElementById("login-form");
    const mfaForm = document.getElementById("mfa-form");
    const setupBox = document.getElementById("setup-box");
    const title = document.getElementById("box-title");
    const codeInput = document.getElementById("code");
    let pending = null;

    loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(loginForm));
        try {
            const { res, json } = await post("/api/login", { username: data.username, password: data.password });
            if (!res.ok) return show(json.error || "Something went wrong.");
            pending = json.pendingToken;

            if (json.step === "setup") {
                const setup = await post("/api/mfa/setup", { pendingToken: pending });
                if (!setup.res.ok) return show(setup.json.error || "Could not start two-step setup.");
                document.getElementById("secret-key").textContent = setup.json.secret.match(/.{1,4}/g).join(" ");
                document.getElementById("account-name").textContent = data.username;
                title.textContent = "Set up two-step login";
                setupBox.hidden = false;
                show("Add the key to your authenticator app, then enter the 6-digit code it shows.", true);
            } else {
                title.textContent = "Two-step verification";
                show("Enter the 6-digit code from your authenticator app.", true);
            }
            loginForm.hidden = true;
            mfaForm.hidden = false;
            codeInput.focus();
        } catch {
            show("Could not reach the server.");
        }
    });

    mfaForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
            const { res, json } = await post("/api/mfa/verify", { pendingToken: pending, code: codeInput.value.trim() });
            if (!res.ok) {
                if (res.status === 401 && /expired/i.test(json.error || "")) {
                    show(json.error + " Reload the page to start again.");
                } else {
                    show(json.error || "Something went wrong.");
                }
                return;
            }
            localStorage.setItem("token", json.token);
            localStorage.setItem("username", json.username);
            location.href = "index.html";
        } catch {
            show("Could not reach the server.");
        }
    });
}

if (location.pathname.endsWith("register.html")) initRegister();
else initLogin();