const DOMAIN = "https:///api/graphql-engine/v1/graphql"; // replace this

async function login(identifier, password) {
  const credentials = btoa(`${identifier}:${password}`);

  try {
    const response = await fetch(`${DOMAIN}/api/auth/signin`, {
      method: "POST",
      headers: {
        "Authorization": `Basic ${credentials}`
      }
    });

    // Handle invalid credentials properly
    if (response.status === 401) {
      throw new Error("Invalid username/email or password");
    }

    if (!response.ok) {
      throw new Error("Something went wrong. Please try again.");
    }

    const data = await response.json();

    // Some APIs return { token }, others return raw string
    const token = data.token || data.jwt || data;

    if (!token) {
      throw new Error("Authentication failed. No token received.");
    }

    localStorage.setItem("jwt", token);

    alert("Login successful!");

    console.log("JWT:", token);
    console.log("Decoded:", parseJwt(token));

  } catch (error) {
    alert(error.message);
  }
}

function logout() {
  localStorage.removeItem("jwt");
  alert("Logged out successfully");
}

function parseJwt(token) {
  try {
    const base64Payload = token.split(".")[1];
    const payload = atob(base64Payload);
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

// Make functions accessible if using type="module"
window.login = login;
window.logout = logout;
