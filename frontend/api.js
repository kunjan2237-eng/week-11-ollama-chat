// Send requests to Hono
async function apiFetch(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        credentials: "include"
    });

    const data = await response.json();

    // Redirect signed-out users to login
    if (response.status === 401 &&
        data.error === "unauthenticated") {

        window.location.href = "/login.html?reason=unauthenticated";
        throw new Error("Please log in first");
    }

    if (!response.ok) {
        throw new Error(data.error || "Request failed");
    }

    return data;
}

// Logout the current user
async function logout() {
    try {
        await apiFetch("/api/logout", {
            method: "POST"
        });

        window.location.href = "/login.html";
    } catch (error) {
        alert(error.message);
    }
}