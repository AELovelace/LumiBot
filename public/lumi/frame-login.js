/* The login page inside a frame, like the games page of comms.sadgirlsclub.wtf (SLB-16). Discord's sign-in refuses to be shown in a frame,
   so there it opens in a small window of its own, and the game loads here as soon as that is done.
   As a page of its own, or without this file, the button stays a plain link. Inside Discord (discordsays.com) nothing changes either: the Activity signs in by itself. */
(function () {
  "use strict";
  const link = document.querySelector("[data-signin]");                                     // "Sign in with Discord"
  if (!link || window.top === window || /(^|\.)discordsays\.com$/.test(location.hostname)) return; // not in somebody's frame
  link.addEventListener("click", function (e) {                                             // open the small window; popup=1 makes the server's last page report back and close itself
    const small = window.open(link.href + "&popup=1", "lumi-sign-in", "popup,width=520,height=760");
    if (small) e.preventDefault(); else link.target = "_blank";                             // windows blocked: a new tab instead, never inside the frame
  });
  window.addEventListener("message", function (e) {                                         // "done": only from our own address
    if (e.origin === location.origin && e.data && e.data.type === "lumi-auth-complete") location.replace(link.dataset.next); // on to the game
  });
})();
